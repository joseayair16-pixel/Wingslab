type Pending = {
  sessionId: string;
  operationId: string;
  expectedRevision: string;
  endpoint: string;
  payloadHash: string;
};

type Request = (path: string, init?: RequestInit) => Promise<Response>;

const STORAGE_KEY = 'sadel.restaurant.push.v2.web.pending';
const LOCK_NAME = 'sadel.restaurant.push.v2.web.lock';

function sessionIdFromToken(token: string): string | null {
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    const payload = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/') +
      '='.repeat((4 - part.length % 4) % 4)));
    return typeof payload.sid === 'string' && /^[0-9a-f-]{36}$/i.test(payload.sid)
      ? payload.sid
      : null;
  } catch {
    return null;
  }
}

function operationId(): string {
  return crypto.randomUUID();
}

async function payloadHash(p256dh: string, auth: string): Promise<string> {
  const input = new TextEncoder().encode(`${p256dh}\0${auth}`);
  const digest = await crypto.subtle.digest('SHA-256', input);
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
}

function validRevision(value: unknown): value is string {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(value)) return false;
  return BigInt(value) < 9223372036854775807n;
}

function readPending(): Pending | null {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  const value = JSON.parse(raw);
  if (!value || typeof value !== 'object' ||
      typeof value.sessionId !== 'string' || !/^[0-9a-f-]{36}$/i.test(value.sessionId) ||
      typeof value.operationId !== 'string' || !/^[0-9a-f-]{36}$/i.test(value.operationId) ||
      !validRevision(value.expectedRevision) ||
      typeof value.endpoint !== 'string' || value.endpoint.length > 2048 ||
      typeof value.payloadHash !== 'string' || !/^[0-9a-f]{64}$/.test(value.payloadHash)) {
    throw new Error('Invalid pending push operation');
  }
  return value as Pending;
}

async function currentRevision(endpoint: string, request: Request): Promise<string> {
  const response = await request('/notifications/web-push-v2/revision', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint }),
  });
  if (!response.ok) throw new Error('Push revision unavailable');
  const body = await response.json();
  if (!body?.success || !validRevision(body.revision)) {
    throw new Error('Invalid push revision response');
  }
  return body.revision;
}

async function send(operation: Pending, p256dh: string, auth: string, request: Request): Promise<
  { status: 'applied' | 'replayed'; revision: string } | { status: 'conflict'; revision: string }
> {
  const response = await request('/notifications/web-push-v2', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'register',
      endpoint: operation.endpoint,
      p256dh,
      auth,
      operationId: operation.operationId,
      expectedRevision: operation.expectedRevision,
    }),
  });
  const body = await response.json().catch(() => null);
  if (response.status === 409 && body?.error?.code === 'PUSH_REVISION_CONFLICT' &&
      validRevision(body.revision)) {
    return { status: 'conflict', revision: body.revision };
  }
  if (!response.ok || body?.success !== true ||
      !['applied', 'replayed'].includes(body.status) ||
      !validRevision(body.revision)) {
    throw new Error('Push registration rejected');
  }
  return { status: body.status, revision: body.revision };
}

/**
 * Persists the operation before sending and serializes all V2 tabs on this
 * browser. A retry replays the exact operation; a new session first reconciles
 * against the server fence before replacing an older pending operation.
 */
export async function registerRestaurantWebPushV2(options: {
  token: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  request: Request;
  isSessionCurrent: () => boolean;
}): Promise<string> {
  const sid = sessionIdFromToken(options.token);
  if (!sid) throw new Error('Invalid restaurant session');
  if (!navigator.locks?.request) throw new Error('Web Locks unavailable');
  return navigator.locks.request(LOCK_NAME, { mode: 'exclusive' }, async () => {
    if (!options.isSessionCurrent()) throw new Error('Restaurant session changed');
    const fingerprint = await payloadHash(options.p256dh, options.auth);
    let operation = readPending();
    if (operation && (operation.sessionId !== sid || operation.endpoint !== options.endpoint ||
        operation.payloadHash !== fingerprint)) {
      const revision = await currentRevision(options.endpoint, options.request);
      operation = null;
      localStorage.removeItem(STORAGE_KEY);
      operation = {
        sessionId: sid, operationId: operationId(), expectedRevision: revision,
        endpoint: options.endpoint, payloadHash: fingerprint,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(operation));
    } else if (!operation) {
      const revision = await currentRevision(options.endpoint, options.request);
      if (!options.isSessionCurrent()) throw new Error('Restaurant session changed');
      operation = {
        sessionId: sid, operationId: operationId(), expectedRevision: revision,
        endpoint: options.endpoint, payloadHash: fingerprint,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(operation));
    }

    let result = await send(operation, options.p256dh, options.auth, options.request);
    if (result.status === 'conflict') {
      if (!options.isSessionCurrent()) throw new Error('Restaurant session changed');
      operation = {
        ...operation,
        operationId: operationId(),
        expectedRevision: result.revision,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(operation));
      result = await send(operation, options.p256dh, options.auth, options.request);
      if (result.status === 'conflict') throw new Error('Push registration conflict');
    }
    const expected = BigInt(operation.expectedRevision) + 1n;
    if (BigInt(result.revision) !== expected) throw new Error('Invalid push revision');
    localStorage.removeItem(STORAGE_KEY);
    return operation.operationId;
  });
}
