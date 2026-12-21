import { getWingslabSiteUrl, WINGSLAB_PUBLIC_PROFILE } from '@sadel/shared';
import type { Metadata } from 'next';
import Script from 'next/script';
import '../styles/globals.css';
import ServiceWorkerRegister from './ServiceWorkerRegister';
import SessionRefreshBootstrap from '../components/SessionRefreshBootstrap';
import InstallAppButton from '../components/InstallAppButton';
import AppUpdateBanner from '../components/AppUpdateBanner';
import { CustomerPushPrompt } from '../components/CustomerPushPrompt';
import SplashScreen from '../components/SplashScreen';
import DriverArrivalModal from '../components/DriverArrivalModal';
import { ClientOnly, PageContent } from '../components/ClientOnly';

const siteUrl = getWingslabSiteUrl();

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: WINGSLAB_PUBLIC_PROFILE.seoTitle,
    template: '%s | WingsLab',
  },
  description: WINGSLAB_PUBLIC_PROFILE.seoDescription,
  applicationName: 'WingsLab',
  authors: [{ name: 'WingsLab', url: siteUrl }],
  creator: 'WingsLab',
  publisher: 'WingsLab',
  category: 'restaurante',
  keywords: [...WINGSLAB_PUBLIC_PROFILE.keywords],
  alternates: { canonical: '/' },
  manifest: '/manifest.webmanifest',
  icons: {
    icon: [
      { url: '/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
      { url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { url: '/app-icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/favicon.ico', sizes: 'any' },
    ],
    apple: [{ url: '/apple-touch-icon-180.png', sizes: '180x180', type: 'image/png' }],
    shortcut: '/favicon-32x32.png',
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'WingsLab',
  },
  openGraph: {
    type: 'website',
    siteName: 'WingsLab',
    locale: 'es_MX',
    url: siteUrl,
    title: WINGSLAB_PUBLIC_PROFILE.seoTitle,
    description: WINGSLAB_PUBLIC_PROFILE.seoDescription,
    images: [{
      url: WINGSLAB_PUBLIC_PROFILE.shareImagePath,
      width: 1200,
      height: 630,
      type: 'image/png',
      alt: 'WingsLab — alitas y sándwiches de pollo en Ciudad Altamirano, Guerrero',
    }],
  },
  twitter: {
    card: 'summary_large_image',
    title: WINGSLAB_PUBLIC_PROFILE.seoTitle,
    description: WINGSLAB_PUBLIC_PROFILE.seoDescription,
    images: [WINGSLAB_PUBLIC_PROFILE.shareImagePath],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-image-preview': 'large',
      'max-snippet': -1,
      'max-video-preview': -1,
    },
  },
  other: {
    'mobile-web-app-capable': 'yes',
  },
};

export const viewport: import('next').Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  colorScheme: 'light dark',
  themeColor: '#ffffff',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="es-MX" className="wl-booting" suppressHydrationWarning>
      <body>
        <Script id="wingslab-theme" strategy="beforeInteractive"
          dangerouslySetInnerHTML={{
            __html: `(function(){
  try {
    var d = document.documentElement;
    var mq = window.matchMedia('(prefers-color-scheme: dark)');
    var preference = 'system';
    try { preference = localStorage.getItem('wingslab.theme') || 'system'; } catch (e) {}
    if (['light', 'dark', 'system'].indexOf(preference) < 0) preference = 'system';
    var syncSystemBars = function(dark) {
      var color = dark ? '#101012' : '#ffffff';
      var metas = document.querySelectorAll('meta[name="theme-color"]');
      for (var i = 0; i < metas.length; i++) metas[i].setAttribute('content', color);
    };
    var apply = function() {
      var dark = preference === 'dark' || (preference === 'system' && mq.matches);
      d.classList.toggle('dark', dark);
      d.classList.toggle('pure-dark', dark);
      d.style.colorScheme = dark ? 'dark' : 'light';
      syncSystemBars(dark);
    };
    apply();
    window.setTimeout(apply, 0);
    if (mq.addEventListener) mq.addEventListener('change', apply);
    window.addEventListener('wingslab:theme', function(e) { preference = e.detail; apply(); });
    window.addEventListener('storage', function(e) { if (e.key === 'wingslab.theme') { preference = e.newValue || 'system'; apply(); } });
  } catch (e) {}
})();`,
          }}
        />
        {/* Debe ser un <script> real en el HTML: con next/script el código queda
            dentro del payload RSC y no se ejecuta hasta hidratar, que es justo
            el caso del que tiene que protegernos. */}
        <script id="wingslab-splash-guard"
          dangerouslySetInnerHTML={{
            __html: `(function(){
  try {
    var KEY = 'wingslab.splash-reload';
    var findSplash = function(){ return document.querySelector('.wl-splash'); };
    var removeSplash = function(){
      document.documentElement.classList.remove('wl-booting');
      // Cubre tanto el splash del layout como el de loading.tsx / navegación.
      var nodes = [].slice.call(document.querySelectorAll('.wl-splash'));
      nodes.forEach(function (s) {
        s.classList.add('is-fading');
        setTimeout(function(){ if (s.parentNode) s.parentNode.removeChild(s); }, 260);
      });
    };
    var attempts = 0;
    try { attempts = parseInt(sessionStorage.getItem(KEY) || '0', 10) || 0; } catch (e) {}
    var recover = function () {
      if (attempts >= 1) return false;
      attempts = 1;
      try { sessionStorage.setItem(KEY, '1'); } catch (e) {}
      window.location.reload();
      return true;
    };
    // Caso más común: un chunk de /_next/static no carga (el servidor de dev se
    // reinició a media carga). Sin ese módulo React no hidrata nunca, así que se
    // recarga una única vez en vez de dejar el splash pegado.
    window.addEventListener('error', function (event) {
      var target = event && event.target;
      if (!target || target.tagName !== 'SCRIPT' || !target.src) return;
      if (target.src.indexOf(location.origin + '/_next/static/') !== 0) return;
      if (window.__wingslabHydrated) return;
      recover();
    }, true);
    // Red de seguridad si el fallo no se anuncia con un evento 'error'.
    setTimeout(function(){
      if (!findSplash() || window.__wingslabHydrated) return;
      recover();
    }, 7000);
    setTimeout(function(){
      if (findSplash()) removeSplash();
    }, attempts >= 1 ? 4000 : 9000);
  } catch (e) {}
})();`,
          }}
        />
        <ServiceWorkerRegister />
        <SessionRefreshBootstrap />
        <ClientOnly><InstallAppButton /></ClientOnly>
        <ClientOnly><AppUpdateBanner /></ClientOnly>
        <ClientOnly><CustomerPushPrompt /></ClientOnly>
        <SplashScreen />
        <PageContent>{children}</PageContent>
        <ClientOnly><DriverArrivalModal /></ClientOnly>
      </body>
    </html>
  );
}
