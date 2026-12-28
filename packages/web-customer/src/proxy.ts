import { NextResponse, type NextRequest } from 'next/server';

/**
 * La PWA del comensal tiene alcance `/`. Para que los enlaces de reparto no se
 * abran dentro de esa PWA, en entornos desplegados las rutas `/reparto/...` del
 * origen del comensal redirigen al origen dedicado de la PWA de reparto.
 *
 * El proxy interno del backend reenvía el HTML original con la cabecera
 * `x-wingslab-driver-proxy: 1`; esas peticiones no deben redirigirse para
 * evitar un bucle.
 */
function isDriverPath(pathname: string): boolean {
  return pathname === '/reparto' || pathname.startsWith('/reparto/');
}

export function proxy(request: NextRequest) {
  const host = request.headers.get('host')?.toLowerCase();
  if (
    (host === '127.0.0.1:3104' || host === 'localhost:3104') &&
    request.nextUrl.pathname === '/'
  ) {
    const destination = request.nextUrl.clone();
    destination.pathname = '/reparto';
    return NextResponse.rewrite(destination);
  }

  if (isDriverPath(request.nextUrl.pathname)) {
    if (request.headers.get('x-wingslab-driver-proxy') === '1') {
      return NextResponse.next();
    }
    const driverOrigin = process.env.NEXT_PUBLIC_DRIVER_URL;
    const environment = process.env.NEXT_PUBLIC_WINGSLAB_ENVIRONMENT;
    if (environment !== 'local' && driverOrigin && request.nextUrl.origin !== driverOrigin) {
      const pathname = request.nextUrl.pathname === '/reparto' ? '/reparto/' : request.nextUrl.pathname;
      const destination = new URL(`${pathname}${request.nextUrl.search}`, driverOrigin);
      return NextResponse.redirect(destination, 307);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/', '/reparto', '/reparto/:path*'],
};
