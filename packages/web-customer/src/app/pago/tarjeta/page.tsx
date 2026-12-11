'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { readStoredSession, WINGSLAB_BUSINESS } from '@sadel/shared';
import CheckoutCardForm from '../../../components/CheckoutCardForm';
import { PageHeader } from '../../../components/PageHeader';
import { canClearPaidCart, getCardCheckoutDraft, setCardCheckoutDraft } from '../../../lib/card-checkout-draft';
import { useCartStore } from '../../../store/cartStore';
import type { SavedCard } from '../../../lib/savedCards';
import { setCardPaymentResult } from '../../../lib/card-payment-result';
import { CardPaymentLoading } from './CardPaymentLoading';
import { cartOwnerForUser } from '../../../lib/cart-owner';

export default function CardPaymentPage() {
  const router = useRouter();
  const [checkout, setCheckout] = useState<{
    body: Record<string, unknown>; token: string; apiBase: string; savedCard: SavedCard | null;
    userId: string; cartSnapshot: string; savedCardsAvailable: boolean;
  } | null>(null);
  const back = `/restaurantes/${encodeURIComponent(WINGSLAB_BUSINESS.restaurantId)}?checkout=true`;
  const publicKey = process.env.NEXT_PUBLIC_MP_PUBLIC_KEY || '';

  useEffect(() => {
    const draft = getCardCheckoutDraft();
    const session = readStoredSession('sadel.customer');
    if (process.env.NEXT_PUBLIC_WINGSLAB_MP_SANDBOX === 'true' && publicKey && draft &&
        draft.restaurantId === WINGSLAB_BUSINESS.restaurantId && session.token &&
        session.user?.id === draft.userId && session.user.role === 'CUSTOMER') {
      setCheckout({ body: draft.body, token: session.token, apiBase: session.apiBase || '/api', savedCard: draft.savedCard ?? null, savedCardsAvailable: draft.savedCardsAvailable === true, userId: draft.userId, cartSnapshot: draft.cartSnapshot });
    } else {
      router.replace(`${back}&cardNotice=unavailable`);
      return;
    }
  }, [back, publicKey, router]);

  return (
    <main className="wl-page-shell min-h-[100dvh]">
      <PageHeader
        backHref={back}
        backLabel="Volver"
        backReplace
        onBack={() => {
          setCardCheckoutDraft(null);
          window.dispatchEvent(new Event('wl:refresh-saved-cards'));
        }}
      />
      <div className="mx-auto w-full max-w-lg px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-6 sm:px-6">
        <h1 className="mb-5 text-center text-lg font-bold tracking-tight sm:text-xl">Pago con tarjeta</h1>
        {checkout ? (
          <CheckoutCardForm body={checkout.body} token={checkout.token} apiBase={checkout.apiBase} savedCard={checkout.savedCard} savedCardsAvailable={checkout.savedCardsAvailable} publicKey={publicKey} onError={() => {}} onVerified={async (state) => {
            const session = readStoredSession('sadel.customer');
            if (session.token && useCartStore.getState().ownerKey === cartOwnerForUser(checkout.userId) &&
                canClearPaidCart(checkout, session.user?.id, JSON.stringify(useCartStore.getState().items))) {
              await useCartStore.getState().clearCartIfExpected(cartOwnerForUser(checkout.userId), JSON.parse(checkout.cartSnapshot));
            }
            const draft = getCardCheckoutDraft();
            if (draft?.userId === checkout.userId && draft.cartSnapshot === checkout.cartSnapshot) setCardCheckoutDraft(null);
            const currentSession = readStoredSession('sadel.customer');
            if (currentSession.token && currentSession.user?.id === checkout.userId) setCardPaymentResult(state);
            router.replace('/');
          }} />
        ) : (
          <CardPaymentLoading />
        )}
      </div>
    </main>
  );
}
