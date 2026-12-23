import { describe, expect, it } from '@jest/globals';
import {
  findPurchaseReversalBlock,
  type VehiclePurchaseReversalFacts,
} from './vehicle-purchase.reversal.js';

const receivedAt = new Date('2026-12-01T10:00:00.000Z');
const vehicle = {
  inventory_role: 'USED' as const,
  stock_status: 'IN_STOCK' as const,
  reserved_for_customer_id: null,
  stock_received_at: receivedAt,
};
const facts: VehiclePurchaseReversalFacts = {
  status: 'RECEIVED',
  acquisition_kind: 'DIRECT',
  received_at: receivedAt,
  vehicle,
  salesSinceReceipt: 0,
};

describe('findPurchaseReversalBlock (AUT-3576)', () => {
  it('allows an unsold received direct purchase', () => {
    expect(findPurchaseReversalBlock(facts)).toBeNull();
  });

  it.each([
    ['NOT_RECEIVED', { status: 'DRAFT' }],
    ['NOT_RECEIVED', { status: 'CANCELLED' }],
    ['TRADE_IN', { acquisition_kind: 'TRADE_IN' }],
    ['VEHICLE_SOLD', { vehicle: null }],
    ['VEHICLE_SOLD', { salesSinceReceipt: 1 }],
    [
      'VEHICLE_SOLD',
      {
        vehicle: {
          ...vehicle,
          inventory_role: 'CUSTOMER',
          stock_status: null,
        },
      },
    ],
    ['VEHICLE_SOLD', { vehicle: { ...vehicle, stock_status: 'SOLD' } }],
    [
      'VEHICLE_SOLD',
      {
        vehicle: {
          ...vehicle,
          stock_received_at: new Date('2026-12-02T10:00:00.000Z'),
        },
      },
    ],
    ['IN_PREP', { vehicle: { ...vehicle, stock_status: 'IN_PREP' } }],
    ['RESERVED', { vehicle: { ...vehicle, stock_status: 'RESERVED' } }],
    ['RESERVED', { vehicle: { ...vehicle, reserved_for_customer_id: 'c1' } }],
  ] as Array<[string, Partial<VehiclePurchaseReversalFacts>]>)(
    'blocks with VEHICLE_PURCHASE_REVERSAL_%s for %j',
    (suffix, change) => {
      expect(findPurchaseReversalBlock({ ...facts, ...change })).toBe(
        `VEHICLE_PURCHASE_REVERSAL_${suffix}`,
      );
    },
  );
});
