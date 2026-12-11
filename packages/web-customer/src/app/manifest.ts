import { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'WingsLab',
    short_name: 'WingsLab',
    description: 'Pide comida y productos en línea. Recoge en tienda o recibe en casa con seguimiento en tiempo real.',
    lang: 'es-MX',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#ffffff',
    categories: ['food', 'shopping', 'lifestyle'],
    icons: [
      {
        src: '/wingslab-oficial-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/wingslab-oficial-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/wingslab-oficial-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
    shortcuts: [
      {
        name: 'Mis pedidos',
        short_name: 'Pedidos',
        url: '/?tab=pedidos',
        icons: [
          {
            src: '/wingslab-oficial-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
        ],
      },
    ],
  };
}
