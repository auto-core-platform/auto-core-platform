import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyRowBillTo,
  linkDeferredBillToDependents,
} from './customer-import.bill-to.js';

const writeEntityAudit = vi.fn().mockResolvedValue(undefined);
const ctx = {
  tenantId: 'tenant-1',
  sourceSystem: 'src',
  jobId: 'job-1',
  actorUserId: 'user-1',
  audit: { writeEntityAudit } as never,
};

function makeTx(
  overrides: {
    mapped?: string | null;
    payerChain?: string | null;
    current?: string | null;
    dependents?: Array<{ entity_id: string | null }>;
  } = {},
) {
  return {
    externalIdMapping: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          overrides.mapped === null || overrides.mapped === undefined
            ? null
            : { entity_id: overrides.mapped },
        ),
    },
    customer: {
      findFirst: vi.fn().mockImplementation(({ where, select }) => {
        if (select?.default_bill_to_customer_id && !select.id) {
          return { default_bill_to_customer_id: overrides.current ?? null };
        }
        return {
          id: where.id,
          default_bill_to_customer_id: overrides.payerChain ?? null,
        };
      }),
      count: vi.fn().mockResolvedValue(0),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    importJobRow: {
      findMany: vi.fn().mockResolvedValue(overrides.dependents ?? []),
    },
  };
}

describe('customer import bill-to second pass', () => {
  it('links a customer to its already-mapped payer', async () => {
    const tx = makeTx({ mapped: 'payer-id' });
    await applyRowBillTo(
      tx as never,
      ctx,
      'cust-1',
      { bill_to_external_id: 'payer-ext' },
      {},
    );
    expect(tx.externalIdMapping.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          source_system: 'src',
          external_id: 'payer-ext',
        }),
      }),
    );
    expect(tx.customer.updateMany).toHaveBeenCalledWith({
      where: { id: 'cust-1', tenant_id: 'tenant-1' },
      data: { default_bill_to_customer_id: 'payer-id' },
    });
  });

  it('does nothing without a bill-to or while the payer is not created yet', async () => {
    const withoutBillTo = makeTx({ mapped: 'payer-id' });
    await applyRowBillTo(withoutBillTo as never, ctx, 'cust-1', {}, {});
    const unmapped = makeTx({ mapped: null });
    await applyRowBillTo(
      unmapped as never,
      ctx,
      'cust-1',
      { bill_to_external_id: 'later' },
      {},
    );
    expect(withoutBillTo.customer.updateMany).not.toHaveBeenCalled();
    expect(unmapped.customer.updateMany).not.toHaveBeenCalled();
  });

  it('keeps an existing bill-to in fill-empty-only mode', async () => {
    const tx = makeTx({ mapped: 'payer-id', current: 'other-payer' });
    await applyRowBillTo(
      tx as never,
      ctx,
      'cust-1',
      { bill_to_external_id: 'payer-ext' },
      { fill_empty_only: true },
    );
    expect(tx.customer.updateMany).not.toHaveBeenCalled();
  });

  it('skips a link that would form a chain instead of failing the job', async () => {
    const tx = makeTx({ mapped: 'payer-id', payerChain: 'someone' });
    await expect(
      applyRowBillTo(
        tx as never,
        ctx,
        'cust-1',
        { bill_to_external_id: 'payer-ext' },
        {},
      ),
    ).resolves.toBeUndefined();
    expect(tx.customer.updateMany).not.toHaveBeenCalled();
  });

  describe('deferred dependents', () => {
    beforeEach(() => {
      writeEntityAudit.mockClear();
    });

    it('links and audits dependents that were applied before their payer existed', async () => {
      const tx = makeTx({ dependents: [{ entity_id: 'dep-1' }] });
      await linkDeferredBillToDependents(
        tx as never,
        ctx,
        'payer-id',
        'payer-ext',
        {},
      );
      expect(tx.importJobRow.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            import_job_id: 'job-1',
            action: { in: ['CREATE', 'UPDATE'] },
            normalized_json: {
              path: ['bill_to_external_id'],
              equals: 'payer-ext',
            },
          }),
        }),
      );
      expect(tx.customer.updateMany).toHaveBeenCalledWith({
        where: { id: 'dep-1', tenant_id: 'tenant-1' },
        data: { default_bill_to_customer_id: 'payer-id' },
      });
      expect(writeEntityAudit).toHaveBeenCalledWith(
        tx,
        'tenant-1',
        'user-1',
        'job-1',
        'Customer',
        'dep-1',
        'UPDATE',
        { default_bill_to_customer_id: null },
        { default_bill_to_customer_id: 'payer-id' },
      );
    });

    it.each([
      ['an entity-less row', [{ entity_id: null }], {}, null],
      ['the payer itself', [{ entity_id: 'payer-id' }], {}, null],
      [
        'fill-empty-only with an existing bill-to',
        [{ entity_id: 'dep-1' }],
        { fill_empty_only: true },
        'existing-payer',
      ],
    ])(
      'leaves %s alone',
      async (_label, dependents, options, currentBillTo) => {
        const tx = makeTx({ dependents, current: currentBillTo });
        await linkDeferredBillToDependents(
          tx as never,
          ctx,
          'payer-id',
          'payer-ext',
          options,
        );
        expect(tx.customer.updateMany).not.toHaveBeenCalled();
        expect(writeEntityAudit).not.toHaveBeenCalled();
      },
    );

    it('skips and does not audit a dependent whose link would form a chain', async () => {
      const tx = makeTx({
        dependents: [{ entity_id: 'dep-1' }],
        payerChain: 'someone',
      });
      await linkDeferredBillToDependents(
        tx as never,
        ctx,
        'payer-id',
        'payer-ext',
        {},
      );
      expect(tx.customer.updateMany).not.toHaveBeenCalled();
      expect(writeEntityAudit).not.toHaveBeenCalled();
    });

    it('fills an empty bill-to in fill-empty-only mode', async () => {
      const tx = makeTx({ dependents: [{ entity_id: 'dep-1' }] });
      await linkDeferredBillToDependents(
        tx as never,
        ctx,
        'payer-id',
        'payer-ext',
        { fill_empty_only: true },
      );
      expect(tx.customer.updateMany).toHaveBeenCalledTimes(1);
    });
  });
});
