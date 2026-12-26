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
        approved_amount_net: null as Prisma.Decimal | null,
        updatedAt: new Date(0),
      },
    ]),
  );
  const written = jest.fn();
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
});
