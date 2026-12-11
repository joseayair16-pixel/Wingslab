import type { Metadata, Viewport } from 'next';

/**
 * Layout de la aplicación del repartidor.
 *
 * Su única responsabilidad es declarar el manifest con alcance `/reparto/` y
 * los metadatos de instalación. El layout raíz declara el manifest del comensal
 * (`/manifest.webmanifest`, alcance `/`); aquí se sobrescribe para este
 * segmento, que es lo que permite instalar las dos apps por separado.
 */
export const metadata: Metadata = {
  applicationName: 'WingsLab Repartidor',
  title: {
    default: 'Repartidor | WingsLab',
    template: '%s | WingsLab Repartidor',
  },
  description:
    'App de reparto de WingsLab: recogida, ruta y entrega desde el enlace del restaurante.',
  manifest: '/reparto/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Repartidor',
  },
  robots: {
    index: false,
    follow: false,
  },
};

export const viewport: Viewport = {
  themeColor: '#f20d12',
};

export default function RepartoLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
