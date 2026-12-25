import { jest } from '@jest/globals';
import { PaymentMethod, Prisma, VehicleDepositStatus } from '@prisma/client';
import { viennaToday } from '../finance/receivables/receivables-bucket.js';
import {
  syncReservationDeposit,
  type DepositIntent,
} from './vehicle-deposit.js';

const scope = {
  tenantId: 't1',
  siteId: 's1',
  vehicleId: 'v1',
  actorUserId: 'u1',
};

const held = {
  id: 'd1',
  customer_id: 'c1',
  amount: new Prisma.Decimal(300),
  method: PaymentMethod.CASH,
  received_on: new Date(`${viennaToday()}T00:00:00.000Z`),
  receipt_number: 'B-1',
};

function fakeTx(existing: typeof held | null) {
  return {
    vehicleDeposit: {
      findFirst: jest.fn(() => Promise.resolve(existing)),
      create: jest.fn(),
      updateMany: jest.fn(),
    },
    site: {
      findFirst: jest.fn(() => Promise.resolve({ legal_entity_id: null })),
    },
    financeSettings: {
      findFirst: jest.fn(() => Promise.resolve({ lock_date: null })),
    },
    $queryRaw: jest.fn(() => Promise.resolve([{ id: 'fs' }])),
  };
}

const sync = (tx: ReturnType<typeof fakeTx>, intent: DepositIntent) =>
  syncReservationDeposit(tx as never, scope, intent);

describe('reservation deposit record (AUT-4444)', () => {
  it('records a new deposit with the person who took it', async () => {
    const tx = fakeTx(null);

    await sync(tx, { customerId: 'c1', amount: 300, method: 'CARD' });

    expect(tx.vehicleDeposit.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        customer_id: 'c1',
        method: PaymentMethod.CARD,
        received_by_user_id: 'u1',
        received_on: new Date(`${viennaToday()}T00:00:00.000Z`),
      }),
    });
  });

  it('leaves an unchanged deposit alone', async () => {
    const tx = fakeTx(held);

    await sync(tx, { customerId: 'c1', amount: 300 });

    expect(tx.vehicleDeposit.updateMany).not.toHaveBeenCalled();
    expect(tx.vehicleDeposit.create).not.toHaveBeenCalled();
  });

  it('drops the receipt number of a bank transfer', async () => {
    const tx = fakeTx(held);

    await sync(tx, {
      customerId: 'c1',
      amount: 300,
      method: 'BANK_TRANSFER',
    });

    expect(tx.vehicleDeposit.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ receipt_number: null }),
      }),
    );
  });

  it.each([
    ['the reservation is lifted', { customerId: null, amount: null }],
    ['another customer reserves', { customerId: 'c2', amount: null }],
    ['the amount is removed', { customerId: 'c1', amount: 0 }],
  ])('asks what happens with the money when %s', async (_case, intent) => {
    await expect(sync(fakeTx(held), intent)).rejects.toMatchObject({
      response: { code: 'RESERVATION_DEPOSIT_RESOLUTION_REQUIRED' },
    });
  });

  it('records the answer and takes the new customer deposit', async () => {
    const tx = fakeTx(held);

    const resolved = await sync(tx, {
      customerId: 'c2',
      amount: 500,
      method: 'CASH',
      resolution: 'PAID_BACK',
    });

    expect(resolved).toBe(VehicleDepositStatus.PAID_BACK);
    expect(tx.vehicleDeposit.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: VehicleDepositStatus.PAID_BACK,
          resolved_by_user_id: 'u1',
        }),
      }),
    );
    expect(tx.vehicleDeposit.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ customer_id: 'c2' }),
    });
  });

  it('refuses a deposit received in the future', async () => {
    await expect(
      sync(fakeTx(null), {
        customerId: 'c1',
        amount: 1,
        method: 'CASH',
        receivedOn: '2999-01-01',
      }),
    ).rejects.toMatchObject({
      response: { code: 'RESERVATION_DEPOSIT_DATE_IN_FUTURE' },
    });
  });

  const legacy = { ...held, method: null, receipt_number: null };
  const inClosedMonth = (tx: ReturnType<typeof fakeTx>) =>
    tx.financeSettings.findFirst.mockResolvedValue({
      lock_date: new Date(Date.now() + 86_400_000),
    } as never);

  it('adds the missing payment type although the day is in a closed month', async () => {
    const tx = fakeTx(legacy as never);
    inClosedMonth(tx);

    await sync(tx, {
      customerId: 'c1',
      amount: 300,
      method: 'CASH',
      receiptNumber: 'B-7',
    });

    expect(tx.vehicleDeposit.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          method: PaymentMethod.CASH,
          receipt_number: 'B-7',
        }),
      }),
    );
  });

  it.each([
    ['another amount', { amount: 400 }],
    ['another day', { receivedOn: '2000-01-01' }],
  ])(
    'still checks the closed month when completing with %s',
    async (_label, change) => {
      const tx = fakeTx(legacy as never);
      inClosedMonth(tx);

      await expect(
        sync(tx, {
          customerId: 'c1',
          amount: 300,
          method: 'CASH',
          ...change,
        }),
      ).rejects.toMatchObject({
        response: { code: 'FISCAL_PERIOD_LOCKED' },
      });
      expect(tx.vehicleDeposit.updateMany).not.toHaveBeenCalled();
    },
  );
});
