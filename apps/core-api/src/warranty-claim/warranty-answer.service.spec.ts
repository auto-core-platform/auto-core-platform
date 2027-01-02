import { describe, expect, it, vi } from 'vitest';
import { Prisma, WarrantyClaimStatus } from '@prisma/client';
import { WarrantyAnswerService } from './warranty-answer.service.js';

const config = {
  fields: [],
  shares: {},
  maxAmounts: {},
  answer: {
    numberColumn: 'Nr',
    statusColumn: 'Status',
    amountColumn: 'Betrag',
    approvedValues: ['ok'],
    rejectedValues: ['no'],
  },
};

/** The service on one submitted claim per number, kept in memory. */
function setup(numbers: string[]) {
  const claims = new Map(
    numbers.map((id) => [
      id,
      {
        id,
        status: WarrantyClaimStatus.SUBMITTED_EXTERNALLY,
        decision_outcome: null as WarrantyClaimStatus | null,
        decision_note: null as string | null,
        type: 'GARANTIE' as const,
        claimed_amount_net: new Prisma.Decimal(1200),
        approved_amount_net: null as Prisma.Decimal | null,
        difference_bearer: null as string | null,
        updatedAt: new Date(0),
      },
    ]),
  );
  const written = vi.fn();
  const tx = {
    warrantyClaim: {
      findFirstOrThrow: ({ where }: { where: { id: string } }) =>
        Promise.resolve({ ...claims.get(where.id)! }),
      updateMany: ({
        where,
        data,
      }: {
        where: { id: string };
        data: object;
      }) => {
        written(where.id);
        Object.assign(claims.get(where.id)!, data);
        return Promise.resolve({ count: 1 });
      },
    },
  };
  const prisma = {
    warrantyBrandSetting: {
      findFirst: () => Promise.resolve({ config }),
    },
    user: { findFirst: () => Promise.resolve({ id: 'user' }) },
    warrantyClaim: {
      findMany: ({ where }: { where: { external_reference: string } }) =>
        Promise.resolve(
          claims.has(where.external_reference)
            ? [{ id: where.external_reference }]
            : [],
        ),
    },
    $transaction: (run: (client: typeof tx) => unknown) => run(tx),
  };
  const service = new WarrantyAnswerService(
    prisma as never,
    {
      getTenantId: () => Promise.resolve('tenant'),
      getAuthenticatedUser: () => ({ userId: 'uid', role: 'OWNER' }),
    } as never,
    { getSiteId: () => Promise.resolve('site') } as never,
    { recordTenantMutation: () => Promise.resolve() } as never,
  );
  return { service, claims, written };
}

describe('WarrantyAnswerService (AUT-4583)', () => {
  it('changes nothing when a file that repeats a number is read again', async () => {
    const { service, claims, written } = setup(['A', 'B']);
    const file = Buffer.from(
      'Nr;Status;Betrag\nA;ok;100\nA;ok;100\nB;ok;100\nB;ok;200\n',
    );

    const first = await service.import(1, file);
    const second = await service.import(1, file);

    const conflicting = [{ number: 'B', reason: 'CONFLICTING_ROWS' }];
    expect(first).toEqual({
      updated: 1,
      unchanged: 0,
      unknown: [],
      skipped: conflicting,
    });
    expect(second).toEqual({
      updated: 0,
      unchanged: 1,
      unknown: [],
      skipped: conflicting,
    });
    expect(written.mock.calls).toEqual([['A']]);
    expect(claims.get('B')!.status).toBe('SUBMITTED_EXTERNALLY');
  });

  it('skips an amount above the claimed one, and an approval of nothing (AUT-4229)', async () => {
    const { service, written } = setup(['A', 'B', 'C']);
    const file = Buffer.from(
      'Nr;Status;Betrag\nA;ok;1200,01\nB;ok;0\nC;no;0\n',
    );

    const result = await service.import(1, file);

    expect(result.skipped).toEqual([
      { number: 'A', reason: 'AMOUNT_NOT_POSSIBLE' },
      { number: 'B', reason: 'AMOUNT_NOT_POSSIBLE' },
    ]);
    expect(written.mock.calls).toEqual([['C']]);
  });

  it('checks the amount a claim already carries when the file approves it (AUT-4229)', async () => {
    const { service, claims, written } = setup(['A']);
    claims.get('A')!.approved_amount_net = new Prisma.Decimal(0);

    const result = await service.import(
      1,
      Buffer.from('Nr;Status;Betrag\nA;ok;\n'),
    );

    expect(result.skipped).toEqual([
      { number: 'A', reason: 'AMOUNT_NOT_POSSIBLE' },
    ]);
    expect(written).not.toHaveBeenCalled();
  });

  it('records a rejection that repeats a higher figure, without that amount (AUT-4229)', async () => {
    const { service, claims } = setup(['A']);

    await service.import(1, Buffer.from('Nr;Status;Betrag\nA;no;1440\n'));

    expect(claims.get('A')).toMatchObject({
      status: 'REJECTED',
      approved_amount_net: null,
    });
  });

  it('drops the bearer once a later answer pays the whole claim (AUT-4229)', async () => {
    const { service, claims } = setup(['A']);
    await service.import(1, Buffer.from('Nr;Status;Betrag\nA;ok;840\n'));
    claims.get('A')!.difference_bearer = 'CUSTOMER';

    await service.import(1, Buffer.from('Nr;Status;Betrag\nA;ok;900\n'));
    expect(claims.get('A')!.difference_bearer).toBe('CUSTOMER');

    await service.import(1, Buffer.from('Nr;Status;Betrag\nA;ok;1200\n'));
    expect(claims.get('A')!.difference_bearer).toBeNull();
  });
});
