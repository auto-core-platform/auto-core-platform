import { describe, expect, it, vi } from 'vitest';
import { StockTransferReservationExpiryService } from './stock-transfer-reservation-expiry.service.js';

describe('StockTransferReservationExpiryService (AUT-3548)', () => {
  const now = new Date('2026-03-08T10:00:00.000Z');

  function setup() {
    const tx = {
      stockTransferReservation: {
        updateManyAndReturn: vi.fn().mockResolvedValue([]),
      },
    };
    const prisma = {
      $transaction: vi.fn(async (run: (client: typeof tx) => unknown) =>
        run(tx),
      ),
    };
    const systemPrisma = {
      tenant: {
        findMany: vi.fn().mockResolvedValue([{ id: 't-1' }, { id: 't-2' }]),
      },
      withCronJobLock: vi.fn(async (_job: string, run: () => unknown) => {
        await run();
        return true;
      }),
    };
    const requestContext = {
      runAsWorker: vi.fn((_tenant: string, run: () => unknown) => run()),
    };
    const service = new StockTransferReservationExpiryService(
      prisma as never,
      systemPrisma as never,
      requestContext as never,
      {} as never,
    );
    return { tx, prisma, service };
  }

  it('releases only expired holds, per tenant', async () => {
    const { tx, service } = setup();

    await service.run(now);

    expect(
      tx.stockTransferReservation.updateManyAndReturn.mock.calls.map(
        ([args]) => args.where,
      ),
    ).toEqual(
      ['t-1', 't-2'].map((tenant) => ({
        tenant_id: tenant,
        expires_at: { lte: now },
        released_at: null,
      })),
    );
  });

  it('continues with the next tenant when one fails', async () => {
    const { prisma, service } = setup();
    prisma.$transaction.mockRejectedValueOnce(new Error('boom'));

    await expect(service.run(now)).resolves.toBe(true);
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });
});
