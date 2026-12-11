import type { PrismaClient } from '@prisma/client';

/**
 * Merchant-side record of saved cards the customer asked WingsLab to forget.
 *
 * The cards themselves live in the payment provider vault. When the provider
 * refuses to delete one (a test credential may authorize reads and card
 * creation but not deletion), WingsLab records the request so the card is never
 * listed again and cannot be used to pay. `providerDeleted` states whether the
 * provider confirmed the deletion; it is never assumed.
 */
type Client = Pick<PrismaClient, 'removedSavedCard'>;

export async function listRemovedSavedCardIds(prisma: Client, customerId: string): Promise<Set<string>> {
  const rows = await prisma.removedSavedCard.findMany({
    where: { customerId },
    select: { cardId: true },
  });
  return new Set(rows.map(row => row.cardId));
}

export async function isSavedCardRemoved(prisma: Client, customerId: string, cardId: string): Promise<boolean> {
  const row = await prisma.removedSavedCard.findUnique({
    where: { customerId_cardId: { customerId, cardId } },
    select: { id: true },
  });
  return Boolean(row);
}

export async function markSavedCardRemoved(
  prisma: Client,
  customerId: string,
  cardId: string,
  providerDeleted: boolean
) {
  return prisma.removedSavedCard.upsert({
    where: { customerId_cardId: { customerId, cardId } },
    create: { customerId, cardId, providerDeleted },
    update: { providerDeleted },
    select: { providerDeleted: true },
  });
}

/** A provider-confirmed deletion makes the merchant-side record unnecessary. */
export async function forgetSavedCardRemoval(prisma: Client, customerId: string, cardId: string) {
  await prisma.removedSavedCard.deleteMany({ where: { customerId, cardId } });
}
