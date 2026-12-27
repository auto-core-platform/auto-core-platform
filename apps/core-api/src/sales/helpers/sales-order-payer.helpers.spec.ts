import { jest } from '@jest/globals';
import {
  nextSalesOrderPayer,
  resolveSalesOrderPayer,
} from './sales-order-payer.helpers.js';

const TENANT = 'tenant-1';

function db(options: { fallback?: string | null; parties?: unknown[] } = {}) {
  const prisma = {
    customer: {
      findFirst: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve({
          id: where.id,
          default_bill_to_customer_id:
            where.id === 'cust-1' ? (options.fallback ?? null) : null,
        }),
      ),
    },
    vehicleParty: {
      findMany: jest.fn(() => Promise.resolve(options.parties ?? [])),
    },
  };
  return { prisma, db: prisma as never };
}

const order = {
  customer_id: 'cust-1',
  vehicle_id: null,
  bill_to_customer_id: 'firm',
};

describe('invoice recipient of a sales order (AUT-3337)', () => {
  it('WHEN the order has no car THEN the customer default pays and no parties are read', async () => {
    const fake = db({ fallback: 'firm' });

    await expect(
      resolveSalesOrderPayer(fake.db, TENANT, { customerId: 'cust-1' }),
    ).resolves.toBe('firm');
    expect(fake.prisma.vehicleParty.findMany).not.toHaveBeenCalled();
    expect(fake.prisma.customer.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'cust-1', tenant_id: TENANT },
      }),
    );
  });

  it('WHEN the car has a leasing company THEN it comes before the customer default', async () => {
    const fake = db({
      fallback: 'firm',
      parties: [
        {
          id: 'p1',
          role: 'LEASING',
          customer_id: 'leasing',
          valid_from: null,
          valid_to: null,
        },
      ],
    });

    await expect(
      resolveSalesOrderPayer(fake.db, TENANT, {
        customerId: 'cust-1',
        vehicleId: 'car-1',
      }),
    ).resolves.toBe('leasing');
  });

  it('WHEN the customer is chosen as recipient THEN nothing separate is stored', async () => {
    const fake = db({ fallback: 'firm' });

    await expect(
      resolveSalesOrderPayer(fake.db, TENANT, {
        customerId: 'cust-1',
        billToCustomerId: 'cust-1',
      }),
    ).resolves.toBeNull();
  });

  it('WHEN an update names no recipient and keeps the customer THEN the stored one stays', async () => {
    await expect(
      nextSalesOrderPayer(db().db, TENANT, order, {}),
    ).resolves.toBeUndefined();
    await expect(
      nextSalesOrderPayer(db().db, TENANT, order, {
        billToCustomerId: 'firm',
      }),
    ).resolves.toBeUndefined();
  });

  it('WHEN the order moves to another customer THEN that customer proposes the recipient', async () => {
    await expect(
      nextSalesOrderPayer(db().db, TENANT, order, { customer_id: 'cust-2' }),
    ).resolves.toBeNull();
  });

  it('WHEN the recipient is removed THEN null is stored', async () => {
    await expect(
      nextSalesOrderPayer(db().db, TENANT, order, { billToCustomerId: null }),
    ).resolves.toBeNull();
  });
});
