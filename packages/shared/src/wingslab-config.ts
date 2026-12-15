import { assertDeploymentOrigin, assertOrigin } from './wingslab-policy';

function publicOrigin(value: string | undefined, role: string, socket = false): string {
  return process.env.NEXT_PUBLIC_WINGSLAB_ENVIRONMENT === 'staging' ||
    process.env.NEXT_PUBLIC_WINGSLAB_ENVIRONMENT === 'production'
    ? assertDeploymentOrigin(value, role, socket)
    : assertOrigin(value, role);
}

// Only the explicitly started local LAN relay sets this cookie. Normal local and
// deployed origins retain the existing strict policy.
function localLanOrigin(port: number): string | null {
  if (typeof window === 'undefined' || window.location.protocol !== 'http:' ||
      !document.cookie.split(';').some(value => value.trim() === 'wingslab_lan=1')) return null;
  const hostname = window.location.hostname;
  if (!/^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})$/.test(hostname)) return null;
  return `http://${hostname}:${port}`;
}

/** Remote client actions require the matching staging-only operator opt-in. */
export function wingslabExternalServicesEnabled(): boolean {
  return process.env.NEXT_PUBLIC_WINGSLAB_ENVIRONMENT === 'staging' &&
    process.env.NEXT_PUBLIC_WINGSLAB_EXTERNAL_SERVICES_ENABLED === 'true';
}

/** Maps is opt-in independently; enabling it never enables unrelated providers. */
export function wingslabGoogleMapsEnabled(): boolean {
  return process.env.WINGSLAB_GOOGLE_MAPS_ENABLED === 'true' &&
    Boolean(process.env.WINGSLAB_GOOGLE_MAPS_API_KEY?.trim());
}

/** Canonical no-store response contract used by both frontend app routes. */
export function wingslabGoogleMapsConfigResponse() {
  const headers = { 'Cache-Control': 'no-store, max-age=0' };
  if (!wingslabGoogleMapsEnabled()) {
    return { status: 503, headers, body: { enabled: false } } as const;
  }
  return {
    status: 200,
    headers,
    body: { enabled: true, apiKey: process.env.WINGSLAB_GOOGLE_MAPS_API_KEY!.trim() },
  } as const;
}

export function getWingslabApiUrl(): string {
  // Server rendering must not loop back to the frontend container itself.
  // This variable is never exposed through Next's public env configuration.
  if (typeof window === 'undefined' && process.env.WINGSLAB_INTERNAL_API_URL) {
    return assertOrigin(process.env.WINGSLAB_INTERNAL_API_URL, 'internalApi', 'container');
  }
  return localLanOrigin(3101) ?? publicOrigin(process.env.NEXT_PUBLIC_API_URL, 'backend');
}

export function getWingslabSocketUrl(): string {
  return localLanOrigin(3101) ?? publicOrigin(process.env.NEXT_PUBLIC_SOCKET_URL, 'backend', true);
}

export function getWingslabCustomerUrl(): string {
  return localLanOrigin(3103) ?? publicOrigin(process.env.NEXT_PUBLIC_CUSTOMER_URL, 'customer');
}

export function getWingslabSiteUrl(): string {
  const role = process.env.NEXT_PUBLIC_WINGSLAB_ROLE;
  return (role === 'customer' ? localLanOrigin(3103) : role === 'restaurant' ? localLanOrigin(3102) : null) ??
    publicOrigin(process.env.NEXT_PUBLIC_SITE_URL, role || '');
}
