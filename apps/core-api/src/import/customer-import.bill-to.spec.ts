import { BadRequestException } from '@nestjs/common';
import {
  applyRowBillTo,
  linkDeferredBillToDependents,
} from './customer-import.bill-to.js';

const ctx = { tenantId: 'tenant-1', sourceSystem: 'src', jobId: 'job-1' };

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
      findFirst: jest
        .fn()
        .mockResolvedValue(
          overrides.mapped === null || overrides.mapped === undefined
            ? null
            : { entity_id: overrides.mapped },
        ),
    },
    customer: {
      findFirst: jest.fn().mockImplementation(({ where, select }) => {
        if (select?.default_bill_to_customer_id && !select.id) {
          return { default_bill_to_customer_id: overrides.current ?? null };
        }
        return {
          id: where.id,
          default_bill_to_customer_id: overrides.payerChain ?? null,
        };
      }),
      count: jest.fn().mockResolvedValue(0),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    importJobRow: {
      findMany: jest.fn().mockResolvedValue(overrides.dependents ?? []),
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

  it('rejects a payer that has its own bill-to (chain)', async () => {
    const tx = makeTx({ mapped: 'payer-id', payerChain: 'someone' });
    await expect(
      applyRowBillTo(
        tx as never,
        ctx,
        'cust-1',
        { bill_to_external_id: 'payer-ext' },
        {},
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('links dependents that were applied before their payer existed', async () => {
    const tx = makeTx({
      dependents: [{ entity_id: 'dep-1' }, { entity_id: null }],
    });
    await linkDeferredBillToDependents(
      tx as never,
      ctx,
      'payer-id',
      'payer-ext',
    );
    expect(tx.importJobRow.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          import_job_id: 'job-1',
          normalized_json: {
            path: ['bill_to_external_id'],
            equals: 'payer-ext',
          },
        }),
      }),
    );
    expect(tx.customer.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.customer.updateMany).toHaveBeenCalledWith({
      where: { id: 'dep-1', tenant_id: 'tenant-1' },
      data: { default_bill_to_customer_id: 'payer-id' },
    });
  });
});
