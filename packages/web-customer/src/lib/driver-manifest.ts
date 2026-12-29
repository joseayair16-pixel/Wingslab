import type { MetadataRoute } from 'next';

/**
 * Manifest de la PWA del repartidor.
 *
 * Se publica en `/reparto/manifest.webmanifest` con alcance `/reparto` para
 * que sea una aplicación instalable distinta de la del comensal. La ruta
 * canónica de entrada es `/reparto` (Next elimina la barra final), por lo que
 * el alcance debe coincidir sin barra para controlar también `/reparto/...`.
 *
 * No crea cuentas ni cambia el reparto: la interfaz sigue siendo un enlace con
 * token en `/reparto/ver/[token]`.
 */
export const driverManifest: MetadataRoute.Manifest = {
  id: '/reparto',
  name: 'RepartoWL',
  short_name: 'RepartoWL',
  description:
    'Consulta tus repartos asignados, confirma recogida, sigue la ruta y registra la entrega.',
  lang: 'es-MX',
  start_url: '/reparto',
  scope: '/reparto',
  display: 'standalone',
  background_color: '#f20d12',
  theme_color: '#ffffff',
  categories: ['business', 'productivity', 'navigation'],
  icons: [
    { src: '/app-icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/app-icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/app-icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
};
