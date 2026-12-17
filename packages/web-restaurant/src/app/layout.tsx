import { getWingslabSiteUrl } from '@sadel/shared';
import type { Metadata } from 'next';
import Script from 'next/script';
import '../styles/globals.css';
import ServiceWorkerRegister from './ServiceWorkerRegister';
import InstallAppButton from '../components/InstallAppButton';
import AppUpdateBanner from '../components/AppUpdateBanner';

const siteUrl = getWingslabSiteUrl();

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: 'WingsLab · Panel del restaurante',
    template: '%s | WingsLab',
  },
  description:
    'Administra pedidos, menú, promociones y reparto propio de WingsLab en Ciudad Altamirano, Guerrero.',
  applicationName: 'WingsLab Restaurante',
  category: 'business',
  robots: {
    index: false,
    follow: false,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
      noarchive: true,
      nosnippet: true,
    },
  },
  manifest: '/manifest.json',
  icons: {
    icon: [
      { url: '/wingslab-oficial-16.png', sizes: '16x16', type: 'image/png' },
      { url: '/wingslab-oficial-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/wingslab-oficial-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/favicon.ico', sizes: 'any' },
    ],
    apple: [{ url: '/wingslab-tab-180.png', sizes: '180x180', type: 'image/png' }],
    shortcut: '/wingslab-tab-32.png',
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'WingsLab Restaurante',
  },
  other: {
    'mobile-web-app-capable': 'yes',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="es-MX" suppressHydrationWarning>
      <head>
        <Script
          id="restaurant-theme-init"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var d=document.documentElement,m=matchMedia('(prefers-color-scheme: dark)'),p='system';try{p=localStorage.getItem('wingslab.restaurant.theme')||'system'}catch(e){};function apply(){var dark=p==='dark'||(p==='system'&&m.matches);d.classList.toggle('dark',dark);d.style.colorScheme=dark?'dark':'light'}apply();m.addEventListener&&m.addEventListener('change',apply);window.addEventListener('wingslab:restaurant-theme',function(e){p=e.detail;apply()});window.addEventListener('storage',function(e){if(e.key==='wingslab.restaurant.theme'){p=e.newValue||'system';apply()}})}catch(e){}})();`,
          }}
        />
        <meta name="color-scheme" content="light dark" />
        <meta name="theme-color" content="#f6f6f4" />
      </head>
      <body>
        <ServiceWorkerRegister />
        <InstallAppButton />
        <AppUpdateBanner />
        {children}
      </body>
    </html>
  );
}
