import { describe, expect, it } from 'vitest';
import { VehicleInventoryRole, VehicleStockStatus } from '@prisma/client';
import { isDealerStock } from './vehicle-in-stock.js';

const car = (
  inventory_role: VehicleInventoryRole,
  stock_status: VehicleStockStatus | null,
) => ({ inventory_role, stock_status });

describe('isDealerStock (AUT-4660)', () => {
  it('counts a dealer car with a stock status', () => {
    for (const role of ['USED', 'NEW', 'DEMO'] as const) {
      expect(isDealerStock(car(role, 'IN_STOCK'))).toBe(true);
    }
    expect(isDealerStock(car('USED', 'RESERVED'))).toBe(true);
  });

  it('does not count an invoiced car, a car without status or a SOLD one', () => {
    expect(isDealerStock(car('CUSTOMER', null))).toBe(false);
    expect(isDealerStock(car('CUSTOMER', 'IN_STOCK'))).toBe(false);
    expect(isDealerStock(car('USED', null))).toBe(false);
    expect(isDealerStock(car('USED', 'SOLD'))).toBe(false);
    expect(isDealerStock(null)).toBe(false);
  });
});
