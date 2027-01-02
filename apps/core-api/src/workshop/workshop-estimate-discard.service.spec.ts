import { describe, expect, it } from 'vitest';
import { WorkshopOrderPurpose, WorkshopOrderStatus } from '@prisma/client';
import { isEmptyEstimateOrder } from './workshop-estimate-discard.service.js';

type OrderUse = Parameters<typeof isEmptyEstimateOrder>[0];

const createdAt = new Date();

const order = (overrides: Record<string, unknown> = {}) =>
  ({
    status: WorkshopOrderStatus.INTAKE,
    purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
    createdAt,
    odometer: null,
    approval_limit_cents: null,
    payer_approval_number: null,
    check_in: null,
    _count: { tasks: 0, tyre_measurements: 0 },
    ...overrides,
  }) as unknown as OrderUse;

describe('isEmptyEstimateOrder (AUT-3893)', () => {
  it('is true for an order opened together with the estimate', () => {
    expect(isEmptyEstimateOrder(order(), createdAt)).toBe(true);
  });

  it.each([
    ['a tyre measurement', { _count: { tasks: 0, tyre_measurements: 1 } }],
    ['an approval limit', { approval_limit_cents: 0 }],
    ['a payer approval', { payer_approval_number: 'AP-1' }],
  ])('is false with %s', (_name, overrides) => {
    expect(isEmptyEstimateOrder(order(overrides), createdAt)).toBe(false);
  });
});
