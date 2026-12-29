import type { Metadata, Viewport } from 'next';

/**
 * Layout de la aplicación del repartidor.
 *
 * Su única responsabilidad es declarar el manifest con alcance `/reparto` (ruta
 * canónica sin barra final) y
 * los metadatos de instalación. El layout raíz declara el manifest del comensal
 * (`/manifest.webmanifest`, alcance `/`); aquí se sobrescribe para este
 * segmento, que es lo que permite instalar las dos apps por separado.
 */
export const metadata: Metadata = {
  applicationName: 'RepartoWL',
  title: {
    default: 'Repartidor',
    template: '%s | WingsLab Repartidor',
  },
  description:
    'App de reparto de WingsLab: recogida, ruta y entrega desde el enlace del restaurante.',
  manifest: '/reparto/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'RepartoWL',
  },
  robots: {
    index: false,
    follow: false,
  },
};

export const viewport: Viewport = {
  themeColor: '#ffffff',
};

export default function RepartoLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
