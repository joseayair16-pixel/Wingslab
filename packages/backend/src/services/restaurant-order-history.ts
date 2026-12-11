import { OrderStatus, Prisma } from '@prisma/client';
import { z } from 'zod';
import { calendarReportRange } from './report-calendar';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'La fecha debe tener formato YYYY-MM-DD.');
const positiveInteger = (label: string, max: number) => z.string()
  .regex(/^[1-9]\d*$/, `${label} debe ser un entero positivo.`)
  .refine(value => Number.isSafeInteger(Number(value)) && Number(value) <= max, `${label} excede el máximo permitido.`)
  .transform(Number);

export const historyQuerySchema = z.object({
  from: date,
  to: date,
  status: z.enum(['ALL', 'DELIVERED', 'REJECTED', 'CANCELLED']).default('ALL'),
  fulfillment: z.enum(['ALL', 'DELIVERY', 'PICKUP']).default('ALL'),
  search: z.string().max(100, 'La búsqueda no puede superar 100 caracteres.').default(''),
  page: positiveInteger('page', 2147483647).optional().transform(value => value ?? 1),
  limit: positiveInteger('limit', 50).optional().transform(value => value ?? 25),
}).superRefine((query, ctx) => {
  try {
    const from = calendarReportRange(new Date(), query.from).from;
    const to = calendarReportRange(new Date(), query.to).to;
    const days = (Date.parse(`${query.to}T00:00:00Z`) - Date.parse(`${query.from}T00:00:00Z`)) / 86400000 + 1;
    if (from >= to || days < 1) throw new Error('La fecha from debe ser anterior o igual a to.');
    if (days > 366) throw new Error('El rango no puede superar 366 días.');
    if ((query.page - 1) * query.limit > 2147483647) throw new Error('La página solicitada excede el máximo permitido.');
  } catch (error) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: error instanceof Error ? error.message : 'Fecha inválida.' });
  }
});

type HistoryQuery = z.infer<typeof historyQuerySchema>;

export function historyWhere(query: HistoryQuery, userId: string, restaurantId?: string): Prisma.OrderWhereInput {
  const statuses: OrderStatus[] = query.status === 'ALL'
    ? ['DELIVERED', 'COMPLETED', 'REJECTED', 'CANCELLED']
    : query.status === 'DELIVERED' ? ['DELIVERED', 'COMPLETED'] : [query.status];
  const terms = query.search.trim().split(/\s+/).filter(Boolean);
  return {
    AND: [
      { OR: [{ restaurant: { userId } }, ...(restaurantId ? [{ supportRestaurantId: restaurantId }] : [])] },
      { status: { in: statuses } },
      { createdAt: { gte: calendarReportRange(new Date(), query.from).from, lt: calendarReportRange(new Date(), query.to).to } },
      ...(query.fulfillment === 'ALL' ? [] : [{ fulfillmentType: query.fulfillment }]),
      ...terms.map(term => {
        const text = term.replace(/[\\%_]/g, '\\$&');
        // The order cards display daily counters as "#12"; accept the same
        // representation when searching, including leading zeroes.
        const number = /^#?\d+$/.test(term) ? Number(term.replace(/^#/, '')) : NaN;
        return { OR: [
          { orderReference: { contains: text, mode: 'insensitive' as const } },
          ...(Number.isSafeInteger(number) && number <= 2147483647 ? [{ dailyCounter: number }] : []),
          { customer: { user: { name: { contains: text, mode: 'insensitive' as const } } } },
          { customer: { user: { lastName: { contains: text, mode: 'insensitive' as const } } } },
          { customer: { user: { phone: { contains: text, mode: 'insensitive' as const } } } },
          { items: { some: { product: { name: { contains: text, mode: 'insensitive' as const } } } } },
        ] };
      }),
    ],
  };
}
