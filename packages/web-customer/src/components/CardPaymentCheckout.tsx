'use client';

import { useEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { useRouter } from 'next/navigation';
import { readStoredSession, WINGSLAB_BUSINESS } from '@sadel/shared';
import CheckoutCardForm from './CheckoutCardForm';
import { PageHeader } from './PageHeader';
import { CardPaymentLoading } from '../app/pago/tarjeta/CardPaymentLoading';
import {
  canClearPaidCart,
  getCardCheckoutDraft,
  setCardCheckoutDraft,
  type CardCheckoutDraft,
} from '../lib/card-checkout-draft';
import { useCartStore } from '../store/cartStore';
import type { SavedCard } from '../lib/savedCards';
import { setCardPaymentResult, type ConfirmedCardPayment } from '../lib/card-payment-result';
import { cartOwnerForUser } from '../lib/cart-owner';
import { fetchCardPaymentConfig } from '../lib/card-payment';

type Props = {
  /** When omitted, read the in-memory draft created by the storefront. */
  draft?: CardCheckoutDraft | null;
  backHref?: string;
  /** If provided, runs on back click; the caller may prevent navigation. */
  onBack?: (event: MouseEvent<HTMLAnchorElement>) => void;
  /** If provided, replaces the default redirect when the card session cannot be restored. */
  onUnavailable?: () => void;
  /** If provided, runs after payment cleanup instead of navigating home. */
  onVerified?: (state: ConfirmedCardPayment) => void;
};

export default function CardPaymentCheckout({
  draft,
  backHref = '/?checkout=true',
  onBack,
  onUnavailable,
  onVerified,
}: Props) {
  const router = useRouter();
  const [checkout, setCheckout] = useState<{
    body: Record<string, unknown>; token: string; apiBase: string; savedCard: SavedCard | null;
    userId: string; cartSnapshot: string; savedCardsAvailable: boolean;
  } | null>(null);
  const [publicKey, setPublicKey] = useState('');
  const callbacksRef = useRef({ onUnavailable, onVerified });
  callbacksRef.current = { onUnavailable, onVerified };

  useEffect(() => {
    let cancelled = false;
    const fail = () => {
      if (cancelled) return;
      if (callbacksRef.current.onUnavailable) {
        callbacksRef.current.onUnavailable();
        return;
      }
      const separator = backHref.includes('?') ? '&' : '?';
      router.replace(`${backHref}${separator}cardNotice=unavailable`);
    };
    const pendingDraft = draft === undefined ? getCardCheckoutDraft() : draft;
    const session = readStoredSession('sadel.customer');
    const sessionToken = session.token;
    if (!pendingDraft || pendingDraft.restaurantId !== WINGSLAB_BUSINESS.restaurantId || !sessionToken ||
        session.user?.id !== pendingDraft.userId || session.user.role !== 'CUSTOMER') {
      fail();
      return () => { cancelled = true; };
    }
    const apiBase = session.apiBase || '/api';
    void fetchCardPaymentConfig(apiBase).then((config) => {
      if (cancelled) return;
      const key = config.publicKey;
      if (!config.cardPaymentsEnabled || !key) {
        fail();
        return;
      }
      setPublicKey(key);
      setCheckout({ body: pendingDraft.body, token: sessionToken, apiBase, savedCard: pendingDraft.savedCard ?? null, savedCardsAvailable: pendingDraft.savedCardsAvailable === true, userId: pendingDraft.userId, cartSnapshot: pendingDraft.cartSnapshot });
    });
    return () => { cancelled = true; };
  }, [backHref, draft, router]);

  return (
    <div className="wl-page-shell min-h-[100dvh]">
      <PageHeader
        backHref={backHref}
        backLabel="Volver"
        backReplace
        onBack={(event) => {
          if (onBack) {
            onBack(event);
            return;
          }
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
            const currentDraft = getCardCheckoutDraft();
            if (currentDraft?.userId === checkout.userId && currentDraft.cartSnapshot === checkout.cartSnapshot) setCardCheckoutDraft(null);
            const currentSession = readStoredSession('sadel.customer');
            if (currentSession.token && currentSession.user?.id === checkout.userId) {
              setCardPaymentResult(state);
              window.dispatchEvent(new Event('wl:card-payment-result'));
            }
            if (callbacksRef.current.onVerified) callbacksRef.current.onVerified(state);
            else router.replace('/');
          }} />
        ) : (
          <CardPaymentLoading />
        )}
      </div>
    </div>
  );
}
