export type GiftOption = { id: string; groupId: string; groupName: string; name: string; price: number };
export type GiftSelection = { cardId: string; productId: string; userId: string; options: GiftOption[]; instructions: string };

/** The server rounds each option independently before summing. */
export function giftExtrasCents(options: readonly { price: number }[]): number {
  return options.reduce((sum, option) => sum + Math.round(Number(option.price) * 100), 0);
}

export function loyaltySelectionNeedsReview(selectedCard: string | null, applied: boolean): boolean {
  return Boolean(selectedCard && !applied);
}

/** Do not submit a saved configuration after the menu or its prices changed. */
export function isGiftSelectionCurrent(
  selection: GiftSelection | null,
  identity: { cardId?: string; productId?: string; userId?: string },
  product: { id: string; isAvailable?: boolean; isAdultOnly?: boolean; sellBy?: string; optionGroups?: readonly { id: string; name: string; minSelection: number; maxSelection: number; options?: readonly { id: string; name: string; price: number; isAvailable: boolean }[] }[] | null } | null | undefined,
): boolean {
  if (!selection || !product || product.isAvailable === false || product.isAdultOnly || (product.sellBy && product.sellBy !== 'UNIT') || selection.cardId !== identity.cardId || selection.productId !== identity.productId || selection.userId !== identity.userId || product.id !== selection.productId) return false;
  const groups = product.optionGroups || [];
  const ids = new Set<string>();
  for (const chosen of selection.options) {
    const group = groups.find(item => item.id === chosen.groupId);
    const option = group?.options?.find(item => item.id === chosen.id);
    if (!option || !option.isAvailable || group?.name !== chosen.groupName || option.name !== chosen.name || !Number.isFinite(Number(option.price)) || Number(option.price) < 0 || !Number.isSafeInteger(Math.round(Number(option.price) * 100)) || Number(option.price) !== Number(chosen.price) || ids.has(chosen.id)) return false;
    ids.add(chosen.id);
  }
  return groups.every(group => {
    const count = selection.options.filter(option => option.groupId === group.id).length;
    return count >= group.minSelection && count <= group.maxSelection;
  });
}
