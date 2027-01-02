import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dispatchVehicleStockList } from './vehicle-stock-list.route.js';
import type { VehicleStockQueryService } from './vehicle-stock-query.service.js';

describe('dispatchVehicleStockList pagination (AUT-2619)', () => {
  const list = vi.fn();
  const listWithCursor = vi.fn();
  const stock = { list, listWithCursor } as unknown as VehicleStockQueryService;

  beforeEach(() => {
    list.mockReset();
    listWithCursor.mockReset();
  });

  const code = (fn: () => unknown) => {
    try {
      fn();
    } catch (error) {
      return (error as { getResponse: () => { code?: string } }).getResponse()
        .code;
    }
    return undefined;
  };

  it.each([
    { limit: '-1' },
    { limit: '1.5' },
    { limit: '10x' },
    { pageSize: 'abc' },
    { page: 'abc' },
    { page: '0' },
  ])('rejects %j in offset mode with INVALID_PAGINATION', (query) => {
    expect(code(() => dispatchVehicleStockList(stock, query))).toBe(
      'INVALID_PAGINATION',
    );
    expect(list).not.toHaveBeenCalled();
  });

  it.each([{ limit: '-1' }, { limit: '1.5' }, { limit: '10x' }])(
    'rejects %j in cursor mode with INVALID_PAGINATION',
    (query) => {
      expect(
        code(() =>
          dispatchVehicleStockList(stock, { ...query, pagination: 'cursor' }),
        ),
      ).toBe('INVALID_PAGINATION');
      expect(listWithCursor).not.toHaveBeenCalled();
    },
  );

  it('passes valid values on as numbers', () => {
    void dispatchVehicleStockList(stock, { page: '2', limit: '30' });
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ page: 2, limit: 30 }),
    );
  });
});
