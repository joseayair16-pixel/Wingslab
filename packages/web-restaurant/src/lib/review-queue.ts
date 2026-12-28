export type ReviewQueueInfo = { available: boolean; headOrderId: string | null };
export type ReviewQueueOrder = {
  id: string;
  status: string;
  reviewQueue?: { queued: boolean | null; position: number | null; eligible: boolean | null } | null;
};

/** Never infer queue membership from creation time, delivery schedule or socket payloads. */
export function reviewQueueIds(queue: ReviewQueueInfo | null | undefined, orders: ReviewQueueOrder[]): string[] {
  if (queue?.available !== true || typeof queue.headOrderId !== 'string') return [];
  const head = orders.find(order => order.id === queue.headOrderId);
  if (!head || head.status !== 'PENDING' || head.reviewQueue?.queued !== true || head.reviewQueue?.eligible !== true) return [];
  const waiting = orders.filter(order => order.id !== head.id && order.status === 'PENDING' &&
    order.reviewQueue?.queued === true &&
    typeof order.reviewQueue.position === 'number' && Number.isFinite(order.reviewQueue.position))
    .sort((a, b) => a.reviewQueue!.position! - b.reviewQueue!.position!);
  return [head.id, ...waiting.map(order => order.id)];
}

/** Evita re-renders y desmontajes innecesarios del modal cuando la cola no cambió. */
export function sameReviewQueue(current: readonly string[], next: readonly string[]): boolean {
  return current.length === next.length && current.every((id, index) => id === next[index]);
}

/** Retira solo el pedido resuelto; conserva el orden y la referencia del resto de la cola. */
export function withoutReviewQueueOrder(current: string[], orderId: string): string[] {
  if (!current.includes(orderId)) return current;
  return current.filter((id) => id !== orderId);
}
