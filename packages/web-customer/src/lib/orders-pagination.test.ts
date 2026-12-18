import { buildOrdersPaginationItems } from './orders-pagination';

describe('orders pagination items', () => {
  test('lists all pages when there are five or fewer pages', () => {
    expect(buildOrdersPaginationItems(1, 1)).toEqual([1]);
    expect(buildOrdersPaginationItems(3, 5)).toEqual([1, 2, 3, 4, 5]);
  });

  test('keeps the current page visible with ellipses in long histories', () => {
    expect(buildOrdersPaginationItems(1, 10)).toEqual([1, 2, 3, 4, 'ellipsis-end', 10]);
    expect(buildOrdersPaginationItems(5, 10)).toEqual([1, 'ellipsis-start', 4, 5, 6, 'ellipsis-end', 10]);
    expect(buildOrdersPaginationItems(10, 10)).toEqual([1, 'ellipsis-start', 7, 8, 9, 10]);
  });
});
