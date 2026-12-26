import { jest } from '@jest/globals';
import { ConflictException } from '@nestjs/common';
import { PaymentStatus, Prisma, VehiclePurchaseStatus } from '@prisma/client';
import { VehicleSaleTradeInReturnService } from './vehicle-sale-trade-in-return.service.js';

type AnyFn = (...args: unknown[]) => Promise<unknown>;
const dec = (value: string) => new Prisma.Decimal(value);

const SALE = {
  trade_in_purchase_id: 'purchase-1',
  invoice: { id: 'invoice-1' },
};

/** A fully credited 20000 invoice paid by a 15000 trade-in, less what was already paid out. */
function setup(options: { paidOut?: string; stockBlock?: string } = {}) {
  const payments = [
    { id: 'p1', status: PaymentStatus.SETTLED, amount: dec('15000') },
  ];
  if (options.paidOut) {
    payments.push({
      id: 'p2',
      status: PaymentStatus.SETTLED,
      amount: dec(options.paidOut).negated(),
    });
  }
  const tx = {
    vehiclePurchase: {
      findFirstOrThrow: jest.fn<AnyFn>().mockResolvedValue({
        id: 'purchase-1',
        status: VehiclePurchaseStatus.RECEIVED,
        year: 2016,
        make: 'Skoda',
        model: 'Octavia',
      }),
    },
    payment: {
      findFirst: jest.fn<AnyFn>().mockResolvedValue({ amount: dec('15000') }),
      updateMany: jest.fn<AnyFn>().mockResolvedValue({ count: 1 }),
    },
    invoice: {
      findFirstOrThrow: jest.fn<AnyFn>().mockResolvedValue({
        total_gross: dec('20000'),
        credit_notes: [{ status: 'FINALIZED', total_gross: dec('20000') }],
        payments,
        write_offs: [],
      }),
    },
  };
  const purchases = {
    findTradeInReturnBlock: jest
      .fn<AnyFn>()
      .mockResolvedValue(options.stockBlock ?? null),
    cancelTradeInTx: jest
      .fn<AnyFn>()
      .mockResolvedValue({ siteId: 'site-1', vehicleId: 'vehicle-2' }),
    deactivateListing: jest.fn<AnyFn>().mockResolvedValue(undefined),
  };
  const service = new VehicleSaleTradeInReturnService(
    {} as never,
    purchases as never,
    { append: jest.fn() } as never,
  );
  return { service, tx, purchases };
}

describe('VehicleSaleTradeInReturnService (AUT-4418)', () => {
  it('describes nothing for a sale without trade-in', async () => {
    const { service, tx } = setup();
    await expect(
      service.describe(
        tx as never,
        { trade_in_purchase_id: null, invoice: null },
        'tenant-1',
        ['site-1'],
      ),
    ).resolves.toBeNull();
  });

  it('offers the return of an unused trade-in car', async () => {
    const { service, tx } = setup();
    await expect(
      service.describe(tx as never, SALE, 'tenant-1', ['site-1']),
    ).resolves.toEqual({
      vehicleLabel: '2016 Skoda Octavia',
      returnBlockedCode: null,
      correctByHand: false,
    });
  });

  it('takes the part payment back, cancels the purchase and takes the listing down', async () => {
    const { service, tx, purchases } = setup();
    const afterCommit = await service.returnCarTx(
      tx as never,
      SALE,
      'tenant-1',
      ['site-1'],
    );
    expect(tx.payment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          invoice_id: 'invoice-1',
          method: 'TRADE_IN_OFFSET',
        }),
        data: expect.objectContaining({ status: 'REVERSED' }),
      }),
    );
    // The invoice page prints a reversal reason as it is, so the system reversal stores none.
    expect(tx.payment.updateMany.mock.calls[0][0]).not.toHaveProperty(
      'data.reversal_reason',
    );
    expect(purchases.cancelTradeInTx).toHaveBeenCalledTimes(1);
    expect(purchases.deactivateListing).not.toHaveBeenCalled();
    await afterCommit();
    expect(purchases.deactivateListing).toHaveBeenCalledWith(
      'tenant-1',
      'purchase-1',
      { siteId: 'site-1', vehicleId: 'vehicle-2' },
    );
  });

  it('allows the return when only other money was paid out', async () => {
    // 5000 cash on top of the trade-in, and exactly that paid out again.
    const { service, tx } = setup();
    tx.invoice.findFirstOrThrow.mockResolvedValue({
      total_gross: dec('20000'),
      credit_notes: [{ status: 'FINALIZED', total_gross: dec('20000') }],
      payments: ['15000', '5000', '-5000'].map((amount, index) => ({
        id: `p${index}`,
        status: PaymentStatus.SETTLED,
        amount: dec(amount),
      })),
      write_offs: [],
    });
    await expect(
      service.describe(tx as never, SALE, 'tenant-1', ['site-1']),
    ).resolves.toMatchObject({ returnBlockedCode: null });
  });

  it.each([
    [{ paidOut: '100' }, 'VEHICLE_SALE_TRADE_IN_CREDIT_USED'],
    [
      { stockBlock: 'VEHICLE_PURCHASE_REVERSAL_VEHICLE_SOLD' },
      'VEHICLE_PURCHASE_REVERSAL_VEHICLE_SOLD',
    ],
  ])('refuses the return and changes nothing: %j', async (options, code) => {
    const { service, tx, purchases } = setup(options);
    const error = await service
      .returnCarTx(tx as never, SALE, 'tenant-1', ['site-1'])
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({ code });
    expect(tx.payment.updateMany).not.toHaveBeenCalled();
    expect(purchases.cancelTradeInTx).not.toHaveBeenCalled();
  });
});
