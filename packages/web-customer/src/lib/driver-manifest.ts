import type { MetadataRoute } from 'next';

/**
 * Manifest de la PWA del repartidor.
 *
 * Se publica en `/reparto/manifest.webmanifest` con alcance `/reparto/` para
 * que sea una aplicación instalable distinta de la del comensal, que usa
 * `/manifest.webmanifest` con alcance `/`. Ambas conviven en el mismo origen.
 *
 * No crea cuentas ni cambia el reparto: la interfaz sigue siendo un enlace con
 * token en `/reparto/ver/[token]`.
 */
export const driverManifest: MetadataRoute.Manifest = {
  id: '/reparto/',
  name: 'WingsLab Repartidor',
  short_name: 'Repartidor',
  description:
    'Consulta tus repartos asignados, confirma recogida, sigue la ruta y registra la entrega.',
  lang: 'es-MX',
  start_url: '/reparto/',
  scope: '/reparto/',
  display: 'standalone',
  background_color: '#ffffff',
  theme_color: '#ffffff',
  categories: ['business', 'productivity', 'navigation'],
  icons: [
    { src: '/wingslab-oficial-192.png?v=3', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/wingslab-oficial-512.png?v=3', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/wingslab-oficial-maskable-512.png?v=3', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
};
