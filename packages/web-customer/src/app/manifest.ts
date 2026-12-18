import { WINGSLAB_PUBLIC_PROFILE } from '@sadel/shared';
import { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'WingsLab | Alitas y sándwiches',
    short_name: 'WingsLab',
    description: WINGSLAB_PUBLIC_PROFILE.seoDescription,
    lang: 'es-MX',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#ffffff',
    categories: ['food', 'shopping', 'lifestyle'],
    icons: [
      {
        src: '/wingslab-oficial-192.png?v=2',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/wingslab-oficial-512.png?v=2',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/wingslab-oficial-maskable-512.png?v=2',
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
            src: '/wingslab-oficial-192.png?v=2',
            sizes: '192x192',
            type: 'image/png',
          },
        ],
      },
    ],
  };
}
