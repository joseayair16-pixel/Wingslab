import { driverManifest } from '../../../lib/driver-manifest';

// Se sirve como archivo estático: el contenido no depende de la petición.
export const dynamic = 'force-static';

export function GET() {
  return new Response(JSON.stringify(driverManifest), {
    headers: {
      'Content-Type': 'application/manifest+json',
      'Cache-Control': 'public, max-age=0, must-revalidate',
    },
  });
}
