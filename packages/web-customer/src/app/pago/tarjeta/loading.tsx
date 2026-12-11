import { WINGSLAB_BUSINESS } from '@sadel/shared';
import { PageHeader } from '../../../components/PageHeader';
import { CardPaymentLoading } from './CardPaymentLoading';

export default function LoadingCardPayment() {
  const back = `/restaurantes/${encodeURIComponent(WINGSLAB_BUSINESS.restaurantId)}?checkout=true`;
  return (
    <main className="wl-page-shell min-h-[100dvh]">
      <PageHeader backHref={back} backLabel="Volver" backReplace />
      <div className="mx-auto w-full max-w-lg px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-6 sm:px-6">
        <h1 className="mb-5 text-center text-lg font-bold tracking-tight sm:text-xl">Pago con tarjeta</h1>
        <CardPaymentLoading />
      </div>
    </main>
  );
}
