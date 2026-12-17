import type { SavedCard } from './savedCards';

export type CardCheckoutDraft = {
  body: Record<string, unknown>;
  userId: string;
  restaurantId: string;
  cartSnapshot: string;
  savedCard?: SavedCard | null;
  savedCardsAvailable?: boolean;
};

// Keep the address and checkout details in memory, never in the URL or storage.
let draft: CardCheckoutDraft | null = null;
export const setCardCheckoutDraft = (value: CardCheckoutDraft | null) => { draft = value; };
export const getCardCheckoutDraft = () => draft;

/** Only clear the exact cart that initiated payment, for the same account. */
export function canClearPaidCart(
  draft: Pick<CardCheckoutDraft, 'userId' | 'cartSnapshot'>,
  currentUserId: string | undefined,
  currentCartSnapshot: string,
): boolean {
  return draft.userId === currentUserId && draft.cartSnapshot === currentCartSnapshot;
}
