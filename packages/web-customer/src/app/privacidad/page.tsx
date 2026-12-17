import { WINGSLAB_PUBLIC_PROFILE } from '@sadel/shared';
import type { Metadata } from 'next';
import { PageHeader } from '../../components/PageHeader';

const title = 'Aviso de privacidad | WingsLab';
const description =
  'Cómo WingsLab usa tus datos para pedidos, entregas y notificaciones en Ciudad Altamirano, Guerrero.';

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  alternates: { canonical: '/privacidad' },
  openGraph: {
    type: 'article',
    title,
    description,
    url: '/privacidad',
    images: [{
      url: WINGSLAB_PUBLIC_PROFILE.shareImagePath,
      width: 1200,
      height: 630,
      type: 'image/png',
      alt: 'WingsLab — alitas y sándwiches de pollo en Ciudad Altamirano',
    }],
  },
  twitter: {
    card: 'summary_large_image',
    title,
    description,
    images: [WINGSLAB_PUBLIC_PROFILE.shareImagePath],
  },
};

export default function PrivacyPage() {
  return (
    <main className="wl-page-shell min-h-screen text-neutral-900 dark:text-neutral-100">
      <PageHeader />
      <div className="mx-auto max-w-3xl space-y-6 px-5 py-8">
        <h1 className="text-2xl font-bold">Aviso de privacidad</h1>
        <p>
          WingsLab es un restaurante de alitas, boneless y sándwiches de pollo en Ciudad Altamirano,
          Guerrero. Este aviso explica qué datos usamos para operar la tienda en línea.
        </p>
        <section className="space-y-2">
          <h2 className="text-lg font-bold">Datos que usamos</h2>
          <p>
            Nombre, teléfono, correo electrónico, direcciones de entrega, referencias, historial de
            pedidos y, si lo autorizas, tu ubicación para calcular la entrega. Los datos completos de
            tarjeta se capturan y procesan directamente con el proveedor de pagos habilitado;
            WingsLab no los almacena.
          </p>
        </section>
        <section className="space-y-2">
          <h2 className="text-lg font-bold">Para qué los usamos</h2>
          <p>
            Para crear y entregar tus pedidos, avisarte del estado, atender aclaraciones, aplicar
            promociones y mantener tu cuenta. Las notificaciones push son opcionales y puedes
            desactivarlas cuando quieras desde tu dispositivo o navegador.
          </p>
        </section>
        <section className="space-y-2">
          <h2 className="text-lg font-bold">Con quién se comparten</h2>
          <p>
            Solo con el personal y los repartidores de WingsLab que atienden tu pedido, y con los
            proveedores necesarios para procesar pagos o entregas. No vendemos tus datos personales.
          </p>
        </section>
        <section className="space-y-2">
          <h2 className="text-lg font-bold">Tus opciones</h2>
          <p>
            Puedes actualizar tus datos desde tu cuenta o solicitar su corrección o eliminación
            contactando al restaurante desde los canales de atención de WingsLab. Conservamos el
            historial necesario para operar el servicio y cumplir obligaciones aplicables.
          </p>
        </section>
        <p className="text-sm text-neutral-500 dark:text-neutral-400">
          Última actualización: diciembre de 2026.
        </p>
        <a href="/" className="inline-block font-semibold text-[#bb0a0e] underline">
          Volver al menú
        </a>
      </div>
    </main>
  );
}
