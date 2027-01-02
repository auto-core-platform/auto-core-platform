import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { mergeEInvoiceRequirements } from './customer-merge.e-invoice.js';
import type { CustomerMergePair } from './customer-merge.types.js';

const pair = {
  tenantId: 'tenant-1',
  sourceId: 'source',
  targetId: 'target',
} as CustomerMergePair;

const row = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  customer_id: id,
  legal_entity_id: 'le-1',
  customer_type: 'B2B',
  established_in_germany: null,
  required_profile: null,
  pdf_consent_at: null,
  ...overrides,
});

async function merge(rows: ReturnType<typeof row>[]) {
  const delegate = {
    findMany: vi.fn().mockResolvedValue(rows),
    updateMany: vi.fn(),
    deleteMany: vi.fn(),
  };
  await mergeEInvoiceRequirements(
    {
      eInvoiceRecipientRequirement: delegate,
    } as unknown as Prisma.TransactionClient,
    pair,
  );
  return delegate;
}

describe('mergeEInvoiceRequirements (AUT-4289)', () => {
  it('moves the source requirement of a seller the target has none for', async () => {
    const delegate = await merge([
      row('source'),
      row('target', { legal_entity_id: 'le-2' }),
    ]);

    expect(delegate.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: 'source' },
      data: { customer_id: 'target' },
    });
    expect(delegate.deleteMany).not.toHaveBeenCalled();
  });

  const consentedAt = new Date('2027-01-02T00:00:00.000Z');

  it.each([
    [
      'keeps the mandate, the business classification and the consent of the source',
      {
        required_profile: 'XRECHNUNG_CII_3_0',
        pdf_consent_at: consentedAt,
        established_in_germany: true,
      },
      { customer_type: 'B2C', established_in_germany: false },
      {
        customer_type: 'B2B',
        established_in_germany: true,
        required_profile: 'XRECHNUNG_CII_3_0',
        pdf_consent_at: consentedAt,
      },
    ],
    [
      'keeps the target public buyer and leaves an unconfirmed foreign seat open',
      { established_in_germany: false },
      { customer_type: 'B2G', required_profile: 'ZUGFERD_EN16931' },
      {
        customer_type: 'B2G',
        established_in_germany: null,
        required_profile: 'ZUGFERD_EN16931',
        pdf_consent_at: null,
      },
    ],
    [
      'stays abroad when both records say so',
      { established_in_germany: false },
      { established_in_germany: false },
      {
        customer_type: 'B2B',
        established_in_germany: false,
        required_profile: null,
        pdf_consent_at: null,
      },
    ],
  ])('%s', async (_name, source, target, data) => {
    const delegate = await merge([
      row('source', source),
      row('target', target),
    ]);

    expect(delegate.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: 'target' },
      data,
    });
    expect(delegate.deleteMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: 'source' },
    });
  });
});
