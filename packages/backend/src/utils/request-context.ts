import { FastifyRequest } from 'fastify';

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

type RequestContextState = {
  requestId: string;
  startedAt: number;
};

function extractOrderId(request: FastifyRequest): string | undefined {
  const params = asRecord(request.params);
  if (typeof params?.id === 'string' && params.id.trim()) {
    return params.id;
  }

  const body = asRecord(request.body);
  if (typeof body?.orderId === 'string' && body.orderId.trim()) {
    return body.orderId;
  }

  return undefined;
}

export function buildRequestContext(request: FastifyRequest) {
  const user = request.user as { sub?: string; role?: string } | undefined;
  const requestContext = getOrCreateRequestContext(request);
  // Query strings can contain search terms, personal data or credentials.
  // Keep the route useful for diagnostics without retaining their contents.
  const safeUrl = (request.url || '/')
    .replace(/(\/public\/delivery-ticket\/)[^/?]+/, '$1[withheld]')
    .replace(/\?.*$/, '?[withheld]');

  return {
    requestId: requestContext.requestId,
    method: request.method,
    url: safeUrl,
    route: request.routeOptions?.url || safeUrl,
    actorId: user?.sub,
    actorRole: user?.role,
    orderId: extractOrderId(request),
  };
}

export function getOrCreateRequestContext(request: FastifyRequest): RequestContextState {
  if (request.requestContext?.requestId && typeof request.requestContext.startedAt === 'number') {
    return request.requestContext;
  }

  const requestIdHeader = request.headers['x-request-id'];
  const requestId =
    typeof requestIdHeader === 'string' && requestIdHeader.trim()
      ? requestIdHeader
      : typeof request.id === 'string' && request.id.trim()
        ? request.id
        : createRequestId();

  const fallbackContext = {
    requestId,
    startedAt: Date.now(),
  };

  request.requestContext = fallbackContext;

  return fallbackContext;
}

export function createRequestId(): string {
  return `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
