import { WINGSLAB_PUBLIC_PROFILE } from '@sadel/shared';
import type { Metadata } from 'next';
import { PageHeader } from '../../components/PageHeader';

const title = 'Términos y condiciones | WingsLab';
const description =
  'Condiciones para pedir en WingsLab: menú, precios, pagos, entregas y cancelaciones en Ciudad Altamirano, Guerrero.';

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  alternates: { canonical: '/terminos' },
  openGraph: {
    type: 'article',
    title,
    description,
    url: '/terminos',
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

export default function TermsPage() {
  return (
    <main className="wl-page-shell min-h-screen text-neutral-900 dark:text-neutral-100">
      <PageHeader />
      <div className="mx-auto max-w-3xl space-y-6 px-5 py-8">
        <h1 className="text-2xl font-bold">Términos y condiciones</h1>
        <p>
          Al pedir en WingsLab aceptas estas condiciones. WingsLab opera en Ciudad Altamirano,
          Guerrero, con menú, pedidos y reparto propio.
        </p>
        <section className="space-y-2">
          <h2 className="text-lg font-bold">Pedidos y precios</h2>
          <p>
            Los productos están sujetos a disponibilidad y horario de atención. Los precios se
            muestran en pesos mexicanos (MXN) y los cargos aplicables se indican antes de confirmar.
            El pedido queda confirmado cuando la tienda lo acepta.
          </p>
        </section>
        <section className="space-y-2">
          <h2 className="text-lg font-bold">Pagos</h2>
          <p>
            Puedes pagar en efectivo al recibir, cuando esté habilitado, o con tarjeta mediante el
            proveedor de pagos. WingsLab no guarda los datos completos de tu tarjeta.
          </p>
        </section>
        <section className="space-y-2">
          <h2 className="text-lg font-bold">Entregas</h2>
          <p>
            Entregamos en la zona de cobertura indicada al confirmar tu dirección. El tiempo
            estimado puede variar por clima, tráfico o demanda. La opción de recoger en tienda está
            disponible cuando se muestra en el menú.
          </p>
        </section>
        <section className="space-y-2">
          <h2 className="text-lg font-bold">Cambios y cancelaciones</h2>
          <p>
            Si necesitas cambiar o cancelar un pedido, contacta al restaurante lo antes posible. Una
            vez que la cocina comenzó la preparación o el repartidor salió, puede no ser posible
            cancelar.
          </p>
        </section>
        <section className="space-y-2">
          <h2 className="text-lg font-bold">Uso de la app</h2>
          <p>
            Usa la app de forma personal y no compartas enlaces privados de reparto. Podemos
            suspender cuentas por uso indebido.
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
