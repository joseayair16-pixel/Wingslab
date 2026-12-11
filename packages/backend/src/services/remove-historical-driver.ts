import { PrismaClient } from '@prisma/client';
import { AppError } from '../errors/app-error';

/** Remove only the assignment and order snapshot the restaurant actually saw. */
export async function removeHistoricalDriver(
  prisma: Pick<PrismaClient, 'order'>,
  order: { id: string; driverId: string; updatedAt: Date },
) {
  try {
    return await prisma.order.update({
      where: {
        id: order.id,
        driverId: order.driverId,
        driverArrivedAt: null,
        updatedAt: order.updatedAt,
      },
      data: { driverId: null },
      include: { customer: { include: { user: true } } },
    });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2025') {
      throw new AppError(409, 'ORDER_STATE_CHANGED', 'El pedido cambió. Consulta su estado antes de reintentar.');
    }
    throw error;
  }
}
