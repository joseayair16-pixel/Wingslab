/** All cooperating writers must acquire this before taking order/token row locks. */
export async function lockOwnDeliveryOrder(tx: {
  $executeRawUnsafe(query: string, ...values: any[]): Promise<unknown>;
}, orderId: string) {
  await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(hashtext($1))', `own-delivery:${orderId}`);
}
