import { jest } from '@jest/globals';
import { Prisma } from '@prisma/client';
import { BankSuggestionsService } from './bank-suggestions.service.js';
import {
  canFileAsLegacy,
  loadLegacyOpenItemHints,
} from './bank-legacy-filing.js';

const transfer = {
  id: 'tx-1',
  tenant_id: 'tenant-1',
  legal_entity_id: 'entity-1',
  reference_text: 'RE-A-1001',
  amount: new Prisma.Decimal(450),
  currency: 'EUR',
  status: 'UNMATCHED',
  is_credit: true,
  is_return_debit: false,
  non_eur: false,
  remitter_iban_fingerprint: null,
};

const row = {
  id: 'item-1',
  doc_no: 'RE-A-1001',
  remaining_amount: new Prisma.Decimal(450),
  customer: { company_name: null, first_name: 'Franz', last_name: 'Huber' },
};

function service(permissions: string[]) {
  const findMany = jest.fn(async () => [row]);
  const empty = { findMany: jest.fn(async () => []) };
  const prisma = {
    tenantMember: { findFirst: jest.fn(async () => ({ user_id: 'user-1' })) },
    siteMembership: empty,
    bankTransaction: { findFirst: jest.fn(async () => transfer) },
    payment: empty,
    invoice: empty,
    financeSettings: { findFirst: jest.fn(async () => null) },
    legacyDocument: { findMany },
  };
  const tenantContext = {
    getTenantId: async () => 'tenant-1',
    getAuthenticatedUser: () => ({ userId: 'uid-1', role: 'ACCOUNTING' }),
  };
  const resolver = {
    resolve: async () => ({ permissions: new Set(permissions) }),
  };
  return {
    findMany,
    suggestions: new BankSuggestionsService(
      prisma as never,
      tenantContext as never,
      {} as never,
      resolver as never,
    ),
  };
}

describe('legacy open item hints (AUT-2978)', () => {
  it('scopes the lookup to tenant, legal entity and open items of the applied snapshot', async () => {
    const findMany = jest.fn(async () => [row]);
    const hints = await loadLegacyOpenItemHints(
      { legacyDocument: { findMany } } as never,
      transfer,
    );
    expect(hints).toEqual([
      {
        id: 'item-1',
        docNo: 'RE-A-1001',
        customerName: 'Franz Huber',
        remainingAmount: '450.00',
      },
    ]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          legal_entity_id: 'entity-1',
          doc_type: 'OPEN_ITEM',
          superseded_by_run_id: null,
        }),
      }),
    );
  });

  it('does not query without a document number in the reference', async () => {
    const findMany = jest.fn();
    await expect(
      loadLegacyOpenItemHints({ legacyDocument: { findMany } } as never, {
        ...transfer,
        reference_text: 'Miete Dezember',
      }),
    ).resolves.toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('offers the item with legacy_open_item.read', async () => {
    const { suggestions } = service(['legacy_open_item.read']);
    const result = await suggestions.list('tx-1');
    expect(result.legacyOpenItems).toHaveLength(1);
  });

  it('neither queries nor names the item without legacy_open_item.read', async () => {
    const { suggestions, findMany } = service([]);
    const result = await suggestions.list('tx-1');
    expect(result.legacyOpenItems).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it.each([
    ['UNMATCHED', 'EUR', 0, true],
    ['IGNORED', 'EUR', 0, false],
    ['UNMATCHED', 'CHF', 0, false],
    ['UNMATCHED', 'EUR', 1, false],
  ] as const)(
    'files a %s %s credit with %i payments: %s',
    (status, currency, count, expected) => {
      const payments = Array.from({ length: count }, () => ({
        status: 'SETTLED' as const,
      }));
      expect(canFileAsLegacy({ status, currency }, payments)).toBe(expected);
    },
  );
});
