import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import http from 'node:http';
import https from 'node:https';
import { getBackendConfiguration, type BackendConfiguration } from '../config/env';

/**
 * La PWA del comensal tiene alcance `/` en su origen. Si el enlace de reparto
 * vive en ese mismo origen, Android puede abrirlo dentro de la PWA del comensal
 * en lugar de la PWA de reparto. Para aislar la PWA de reparto sin un tercer
 * hosting, el backend Railway sirve las rutas `/reparto/*` de `web-customer`
 * como proxy inverso en su propio origen HTTPS.
 */
const EXACT_ASSETS = [
  '/reparto',
  '/sw.js',
  '/manifest.webmanifest',
  '/favicon.ico',
  '/favicon-16x16.png',
  '/favicon-32x32.png',
  '/apple-touch-icon-180.png',
  '/app-icon.png',
  '/app-icon-192.png',
  '/app-icon-512.png',
  '/badge.png',
  '/icon.svg',
  '/og-wingslab.png',
  '/category-art.svg',
  '/wingslab-oficial-192.png',
];

const HOP_BY_HOP_REQUEST_HEADERS = new Set([
  'host',
  'connection',
  'content-length',
  'transfer-encoding',
  'upgrade',
  'keep-alive',
  'proxy-connection',
  'te',
  'trailer',
  // La sesión de reparto vive en localStorage; no reenviamos cookies ni tokens
  // de otros orígenes al upstream.
  'cookie',
  'authorization',
  'forwarded',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-forwarded-port',
  'x-real-ip',
]);

const STATIC_ASSET_EXTENSION_RE = /\.(?:png|jpe?g|webp|svg|ico|mp3|css|js|woff2?)$/i;

const HOP_BY_HOP_RESPONSE_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

export function resolveDriverWebProxyTarget(rawUrl: string): { pathname: string; query: string } | null {
  const raw = rawUrl || '/';
  if (!raw.startsWith('/') || raw.startsWith('//')) return null;
  const queryIndex = raw.indexOf('?');
  const pathname = queryIndex === -1 ? raw : raw.slice(0, queryIndex);
  const query = queryIndex === -1 ? '' : raw.slice(queryIndex);
  if (pathname === '/reparto' || pathname === '/reparto/' || pathname.startsWith('/reparto/')) {
    return { pathname, query };
  }
  if (pathname.startsWith('/_next/') || pathname.startsWith('/sounds/')) return { pathname, query };
  if (EXACT_ASSETS.includes(pathname)) return { pathname, query };
  // Recursos públicos de la app (imágenes, iconos, etc.). Evita 404 si el
  // frontend agrega un asset nuevo sin actualizar la lista explícita.
  if (STATIC_ASSET_EXTENSION_RE.test(pathname)) return { pathname, query };
  return null;
}

export function rewriteDriverWebLocation(value: string, upstreamOrigin: string, driverOrigin: string): string {
  if (value.startsWith(`${upstreamOrigin}/`)) return `${driverOrigin}${value.slice(upstreamOrigin.length)}`;
  if (value === upstreamOrigin) return driverOrigin;
  return value;
}

export function registerDriverWebProxyRoutes(
  app: FastifyInstance,
  config: Pick<BackendConfiguration, 'customerWebUrl' | 'driverAppUrl'>,
): void {
  const upstreamOrigin = config.customerWebUrl;
  const driverOrigin = config.driverAppUrl;

  const handler = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return reply.callNotFound();
    const target = resolveDriverWebProxyTarget(request.raw.url || '/');
    if (!target) return reply.callNotFound();

    const upstreamUrl = `${upstreamOrigin}${target.pathname}${target.query}`;
    const headers: Record<string, string | string[]> = {};
    for (const [key, value] of Object.entries(request.headers)) {
      if (value === undefined || HOP_BY_HOP_REQUEST_HEADERS.has(key.toLowerCase())) continue;
      headers[key] = value;
    }
    headers['x-wingslab-driver-proxy'] = '1';

    const url = new URL(upstreamUrl);
    const transport = url.protocol === 'https:' ? https : http;

    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      const upstreamRequest = transport.request(url, { method: request.method, headers }, (upstreamResponse) => {
        if (reply.raw.destroyed) {
          upstreamResponse.resume();
          finish();
          return;
        }
        const responseHeaders: Record<string, string | string[]> = {};
        for (const [key, value] of Object.entries(upstreamResponse.headers)) {
          if (value === undefined || HOP_BY_HOP_RESPONSE_HEADERS.has(key.toLowerCase())) continue;
          const lower = key.toLowerCase();
          if ((lower === 'location' || lower === 'content-location') && typeof value === 'string') {
            responseHeaders[key] = rewriteDriverWebLocation(value, upstreamOrigin, driverOrigin);
          } else {
            responseHeaders[key] = value;
          }
        }
        reply.hijack();
        reply.raw.writeHead(upstreamResponse.statusCode || 502, responseHeaders);
        if (request.method === 'HEAD') {
          upstreamResponse.resume();
          reply.raw.end();
          finish();
          return;
        }
        upstreamResponse.pipe(reply.raw);
        upstreamResponse.on('end', finish);
        upstreamResponse.on('error', () => {
          reply.raw.destroy();
          finish();
        });
      });

      upstreamRequest.setTimeout(15_000, () => {
        upstreamRequest.destroy(new Error('driver web proxy timeout'));
      });
      upstreamRequest.on('error', (error) => {
        request.log.warn({ err: error, path: target.pathname }, 'No se pudo servir la PWA de reparto');
        if (!reply.raw.headersSent) {
          void reply.code(502).send({
            success: false,
            error: { code: 'DRIVER_WEB_UNAVAILABLE', message: 'La app de reparto no está disponible en este momento.' },
          });
        } else {
          reply.raw.destroy();
        }
        finish();
      });
      request.raw.on('aborted', () => upstreamRequest.destroy());
      upstreamRequest.end();
    });
  };

  const routeOptions = { config: { rateLimit: false as const } };
  for (const url of EXACT_ASSETS) {
    app.get(url, routeOptions, handler);
  }
  // Catch-all acotado por `resolveDriverWebProxyTarget`; solo reenvía rutas
  // de reparto, `_next`, sonidos y recursos estáticos con extensión conocida.
  app.get('/*', routeOptions, handler);
}

export function registerDriverWebRoutes(app: FastifyInstance): void {
  let config: BackendConfiguration;
  try {
    config = getBackendConfiguration();
  } catch {
    // Pruebas herméticas o arranque sin configuración explícita: no hay proxy.
    return;
  }
  if (config.profile !== 'railway' || config.driverAppUrl === config.customerWebUrl) return;
  registerDriverWebProxyRoutes(app, config);
}
