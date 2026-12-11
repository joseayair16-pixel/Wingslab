import { NextResponse, type NextRequest } from 'next/server';

/**
 * The optional local reparto ingress forwards port 3104 to this application.
 * Rewrite only its root internally: the browser keeps the independent origin
 * and `/` in its address bar, while the existing reparto interface is reused.
 * Other hosts, customer routes and existing QR links remain unchanged.
 */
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
  return NextResponse.next();
}

export const config = {
  matcher: '/',
};
