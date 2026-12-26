import { jest } from '@jest/globals';
import { Prisma } from '@prisma/client';
import { assertBuyerIsNotDriver } from './vehicle-sale-financing.errors.js';
import { VehicleSaleFinancingService } from './vehicle-sale-financing.service.js';

const leasing = {
  kind: 'LEASING',
  state: 'APPROVED',
  driver_customer_id: 'driver',
  contract_number: 'LV-1',
  contract_ends_on: null,
};

/** An invoiced leasing sale: its car belongs to the customer now and is no stock any more. */
function invoicedLeasing() {
  const tx = {
    vehicleSale: {
      updateMany: jest.fn(async (_args: unknown) => ({ count: 1 })),
    },
    vehicleSaleFinancing: { upsert: jest.fn(async (_args: unknown) => ({})) },
    vehicleParty: {
      deleteMany: jest.fn(async () => ({ count: 0 })),
      updateMany: jest.fn(async () => ({ count: 0 })),
    },
    user: { findFirst: jest.fn(async () => null) },
  };
  const sales = {
    assertSellable: jest.fn(async () => {
      throw new Error('the car is not in stock');
    }),
    findOne: jest.fn(async () => ({ id: 'sale' })),
  };
  const prisma = {
    vehicleSale: {
      findFirst: jest.fn(async () => ({
        id: 'sale',
        status: 'INVOICED',
        site_id: null,
        customer_id: 'company',
        vehicle_id: 'car',
        sale_price: new Prisma.Decimal(25000),
        total_gross: null,
        financing: leasing,
      })),
    },
    $transaction: async (work: (client: unknown) => Promise<unknown>) =>
      work(tx),
  };
  const service = new VehicleSaleFinancingService(
    prisma as never,
    {
      getTenantId: async () => 'tenant',
      getAuthenticatedUser: () => undefined,
    } as never,
    { listAuthorizedSiteIds: async () => ['site'] } as never,
    sales as never,
    { recordTenantMutation: jest.fn(async () => undefined) } as never,
    { getSource: () => 'API' } as never,
  );
  return { service, sales, tx };
}

describe('financing of a leasing sale', () => {
  it('takes a new state after the invoice without checking the car as stock', async () => {
    const { service, sales, tx } = invoicedLeasing();

    await service.upsert('sale', {
      kind: 'LEASING',
      state: 'PAID_OUT',
      contract_number: 'LV-1',
    });

    expect(sales.assertSellable).not.toHaveBeenCalled();
    expect(tx.vehicleSaleFinancing.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ state: 'PAID_OUT' }),
      }),
    );
    expect(tx.vehicleSale.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { updatedAt: expect.any(Date) },
      }),
    );
  });

  it('does not take the driver as the buyer of a draft', () => {
    expect(() => assertBuyerIsNotDriver('driver', leasing)).toThrow();
    expect(() => assertBuyerIsNotDriver('company', leasing)).not.toThrow();
    expect(() => assertBuyerIsNotDriver('driver', null)).not.toThrow();
  });
});
