export type OrdersPaginationItem = number | 'ellipsis-start' | 'ellipsis-end';

/** Classic compact pagination: at most 5 numbered pages and 2 ellipses. */
export function buildOrdersPaginationItems(currentPage: number, totalPages: number): OrdersPaginationItem[] {
  const total = Math.max(1, Math.trunc(totalPages));
  const current = Math.min(total, Math.max(1, Math.trunc(currentPage)));
  if (total <= 5) return Array.from({ length: total }, (_, index) => index + 1);

  const items: OrdersPaginationItem[] = [1];
  if (current <= 3) {
    items.push(2, 3, 4, 'ellipsis-end', total);
  } else if (current >= total - 2) {
    items.push('ellipsis-start', total - 3, total - 2, total - 1, total);
  } else {
    items.push('ellipsis-start', current - 1, current, current + 1, 'ellipsis-end', total);
  }
  return items;
}
