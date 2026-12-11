import { PaymentStatus, PrismaClient, type Prisma } from '@prisma/client';
import { enqueueRestaurantCardRefund } from './checkout-refund-enqueue';

type DbClient = PrismaClient | Prisma.TransactionClient;
type RefundableOrder = {
  id: string;
  clientOrderKey: string | null;
  paymentMethod: string;
  paymentStatus: PaymentStatus;
};

/**
 * Enqueue durable full card refunds. The request is idempotent by order ID,
 * so concurrent cancellations issue at most one provider refund.
 */
export async function enqueueCancellationRefunds(
  client: DbClient,
  order: RefundableOrder,
  reason: string,
): Promise<string | null> {
  void reason; // Kept in the shared cancellation contract; the card provider refund does not use it.
  return enqueueRestaurantCardRefund(client, order);
}
