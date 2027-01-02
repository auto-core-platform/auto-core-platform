import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  mergeAccountingProfileSerializerParams,
  parseMarginSchemeSerializerParams,
  serializeAccountingProfileSerializerParams,
} from '../accounting-profile/accounting-profile.serializer-params.js';
import {
  computeSignedTotals,
  loadAccountingExportCandidates,
} from './accounting-export-candidates.js';
import {
  allocationRulesForProfile,
  type AccountingExportAllocationRules,
} from './accounting-export-allocation-rules.js';
import type { AccountingExportCandidate } from './accounting-export.types.js';
import { serializeDatevBuchungsstapel } from './datev-serializer.js';

const DATEV_CODE = 'ACP-DATEV-DE-EUR-1';
const DATE = '2026-03-10';

const datevRules = allocationRulesForProfile(DATEV_CODE, {
  marginScheme: {
    enabled: true,
    vatAccount: '1776',
    tradeInAccount: '3980',
  },
});

const allocation = {
  profileCode: DATEV_CODE,
  profileVersion: 1,
  sourceCategoryKey: 'vehicle_margin',
  sourceCategoryLabel: 'Vehicle margin scheme',
  revenueAccount: '8195',
  debtorAccount: '1400',
  taxMode: 'MARGIN_SCHEME',
  taxRate: '0.00',
  taxTreatment: 'automatic',
  buKey: null,
  countryIso: 'DE',
  currency: 'EUR',
};

const vehicle = { id: 'item-car', gross: '20000.00' };
const tradeIn = { id: 'item-trade-in', gross: '-15000.00' };

function snapshotItems(lines: (typeof vehicle)[]) {
  return lines.map((line) => ({
    ...line,
    net: line.gross,
    tax: '0.00',
    accounting_allocation: allocation,
  }));
}

const frozen = {
  schema_version: 2,
  tax_mode: 'MARGIN_SCHEME',
  margin: { margin_tax: '1596.64' },
  tax_breakdown: [],
};

function invoice(lines: (typeof vehicle)[]) {
  return {
    id: 'inv-1',
    status: 'FINALIZED',
    invoice_number: 'RE-2026-0010',
    site_id: 'site-1',
    legal_entity_id: 'le-1',
    date: new Date(`${DATE}T12:00:00.000Z`),
    tax_mode: 'MARGIN_SCHEME',
    snapshot: {
      ...frozen,
      document_kind: 'INVOICE',
      site_id: 'site-1',
      legal_entity_id: 'le-1',
      total_net: '5000.00',
      total_tax: '0.00',
      snapshot_created_at: `${DATE}T12:00:00.000Z`,
      currency: 'EUR',
      seller: { name: 'Seller GmbH' },
      items: snapshotItems(lines),
      total_gross: '5000.00',
    },
    items: lines.map((line) => ({
      id: line.id,
      accounting_snapshot: allocation,
    })),
  };
}

function creditNote(lines: (typeof vehicle)[]) {
  return {
    id: 'cn-1',
    credit_number: 'CN-2026-0004',
    status: 'FINALIZED',
    site_id: 'site-1',
    legal_entity_id: 'le-1',
    date: new Date(`${DATE}T12:00:00.000Z`),
    snapshot: {
      ...frozen,
      document_kind: 'CREDIT_NOTE',
      date: DATE,
      original_document: { id: 'inv-1', number: 'RE-2026-0010' },
      items: snapshotItems(lines),
    },
    items: [],
  };
}

function load(
  rules: AccountingExportAllocationRules,
  invoices: unknown[],
  creditNotes: unknown[] = [],
): Promise<AccountingExportCandidate[]> {
  const prisma = {
    invoiceDownPayment: { findMany: vi.fn().mockResolvedValue([]) },
    invoice: { findMany: vi.fn().mockResolvedValue(invoices) },
    creditNote: { findMany: vi.fn().mockResolvedValue(creditNotes) },
    inventoryTransaction: { findMany: vi.fn().mockResolvedValue([]) },
    vendorCreditNote: { findMany: vi.fn().mockResolvedValue([]) },
    site: { findMany: vi.fn().mockResolvedValue([]) },
    vehiclePurchase: { findMany: vi.fn().mockResolvedValue([]) },
    vehiclePurchasePayment: { findMany: vi.fn().mockResolvedValue([]) },
    accountingExport: { findMany: vi.fn().mockResolvedValue([]) },
    vehicleTradeInRevaluation: { findMany: vi.fn().mockResolvedValue([]) },
    vehicleSale: { findMany: vi.fn().mockResolvedValue([]) },
    vehicleLedgerEntry: { findMany: vi.fn().mockResolvedValue([]) },
    payment: { findMany: vi.fn().mockResolvedValue([]) },
    purchaseInvoice: { findMany: vi.fn().mockResolvedValue([]) },
    invoiceWriteOff: { findMany: vi.fn().mockResolvedValue([]) },
    legalEntity: { findMany: vi.fn().mockResolvedValue([]) },
  } as unknown as PrismaService;
  return loadAccountingExportCandidates(
    prisma,
    'tenant-1',
    'le-1',
    new Date('2026-03-01T00:00:00.000Z'),
    new Date('2026-03-31T00:00:00.000Z'),
    rules,
  );
}

const bookings = (candidate: AccountingExportCandidate) =>
  candidate.rows.map((row) => [
    row.polarity,
    row.gross,
    row.debtorAccount,
    row.revenueAccount,
  ]);

/** Debit minus credit on the debtor: what the buyer still owes. */
const debtorBalance = (candidate: AccountingExportCandidate) =>
  candidate.rows
    .reduce(
      (sum, row) =>
        row.polarity === 'S' ? sum.plus(row.gross) : sum.minus(row.gross),
      new Prisma.Decimal(0),
    )
    .toFixed(2);

/** The data lines of the DATEV file: amount, side, account, contra account. */
function datevLines(candidate: AccountingExportCandidate): string[][] {
  const { csvText } = serializeDatevBuchungsstapel({
    profile: {
      version: 1,
      profileCode: DATEV_CODE,
      formatVersion: 'EXTF-700-Buchungsstapel-13',
      chart: 'SKR03',
      accountLength: 4,
      advisorNumber: '12345',
      clientNumber: '1',
      fiscalYearStartMonth: 1,
      defaultDebtorAccount: '1400',
      serializerParams: {},
      isEnabled: true,
    },
    dateFrom: '2026-03-01',
    dateTo: '2026-03-31',
    createdAt: new Date('2026-04-01T00:00:00.000Z'),
    rows: candidate.rows,
  });
  return csvText
    .trimEnd()
    .split('\r\n')
    .slice(2)
    .map((line) => {
      const fields = line.split(';');
      return [fields[0], fields[1], fields[6], fields[7]];
    });
}

describe('accounting export of a margin sale with trade-in (AUT-4361)', () => {
  it('DATEV invoice with trade-in: full price, margin VAT and the trade-in posting', async () => {
    const [candidate] = await load(datevRules, [invoice([vehicle, tradeIn])]);

    expect(candidate.blockers).toEqual([]);
    expect(bookings(candidate)).toEqual([
      ['S', '18403.36', '1400', '8195'],
      ['S', '1596.64', '1400', '1776'],
      ['H', '15000.00', '1400', '3980'],
    ]);
    expect(debtorBalance(candidate)).toBe('5000.00');
    expect(datevLines(candidate)).toEqual([
      ['18403,36', '"S"', '1400', '8195'],
      ['1596,64', '"S"', '1400', '1776'],
      ['15000,00', '"H"', '1400', '3980'],
    ]);
    expect(
      computeSignedTotals(candidate.rows).map((bucket) => [
        bucket.account,
        bucket.gross,
      ]),
    ).toEqual([
      ['1776', '1596.64'],
      ['3980', '-15000.00'],
      ['8195', '18403.36'],
    ]);
  });

  it('AUT-3583: books a trade-in frozen beside the lines like the old negative line', async () => {
    const frozenOffset = invoice([vehicle]);
    Object.assign(frozenOffset.snapshot, {
      total_gross: '20000.00',
      in_kind_offset: { description: 'Trade-in', amount: '15000.00' },
    });

    const [candidate] = await load(datevRules, [frozenOffset]);

    expect(candidate.blockers).toEqual([]);
    expect(datevLines(candidate)).toEqual([
      ['18403,36', '"S"', '1400', '8195'],
      ['1596,64', '"S"', '1400', '1776'],
      ['15000,00', '"H"', '1400', '3980'],
    ]);
    expect(debtorBalance(candidate)).toBe('5000.00');
  });

  it('AUT-3583: names the trade-in account when a frozen offset cannot be booked', async () => {
    const frozenOffset = invoice([vehicle]);
    Object.assign(frozenOffset.snapshot, {
      in_kind_offset: { description: 'Trade-in', amount: '15000.00' },
    });
    const rules = allocationRulesForProfile(DATEV_CODE, {
      marginScheme: { enabled: true, vatAccount: '1776' },
    });

    const [candidate] = await load(rules, [frozenOffset]);

    expect(candidate.blockers.map((blocker) => blocker.code)).toEqual([
      'TRADE_IN_ACCOUNT_MISSING',
    ]);
  });

  it('DATEV invoice without trade-in: no trade-in account needed', async () => {
    const rules = allocationRulesForProfile(DATEV_CODE, {
      marginScheme: { enabled: true, vatAccount: '1776' },
    });
    const [candidate] = await load(rules, [invoice([vehicle])]);

    expect(candidate.blockers).toEqual([]);
    expect(datevLines(candidate)).toEqual([
      ['18403,36', '"S"', '1400', '8195'],
      ['1596,64', '"S"', '1400', '1776'],
    ]);
  });

  it('DATEV credit note with trade-in: the same postings on the opposite side', async () => {
    const [candidate] = await load(
      datevRules,
      [],
      [creditNote([vehicle, tradeIn])],
    );

    expect(candidate.blockers).toEqual([]);
    expect(datevLines(candidate)).toEqual([
      ['18403,36', '"H"', '1400', '8195'],
      ['1596,64', '"H"', '1400', '1776'],
      ['15000,00', '"S"', '1400', '3980'],
    ]);
    expect(debtorBalance(candidate)).toBe('-5000.00');
  });

  it('DATEV credit note without trade-in: two postings on the credit side', async () => {
    const [candidate] = await load(datevRules, [], [creditNote([vehicle])]);

    expect(datevLines(candidate)).toEqual([
      ['18403,36', '"H"', '1400', '8195'],
      ['1596,64', '"H"', '1400', '1776'],
    ]);
  });

  it('names the setting when the trade-in account is missing', async () => {
    const rules = allocationRulesForProfile(DATEV_CODE, {
      marginScheme: { enabled: true, vatAccount: '1776' },
    });
    const [sale, credit] = await load(
      rules,
      [invoice([vehicle, tradeIn])],
      [creditNote([vehicle, tradeIn])],
    );

    for (const candidate of [sale, credit]) {
      expect(candidate.blockers).toEqual([
        expect.objectContaining({
          code: 'TRADE_IN_ACCOUNT_MISSING',
          message:
            'The trade-in account (marginScheme.tradeInAccount) is not configured for this export profile.',
        }),
      ]);
      expect(candidate.rows).toEqual([]);
    }
  });

  it.each(['ACP-RZL-AT-EUR-1', 'ACP-BMD-AT-EUR-1'])(
    '%s books no margin document, with or without trade-in (ADR-0023)',
    async (profileCode) => {
      const rules = allocationRulesForProfile(profileCode, {});
      for (const lines of [[vehicle], [vehicle, tradeIn]]) {
        const [candidate] = await load(rules, [invoice(lines)]);

        expect(candidate.blockers.map((blocker) => blocker.code)).toContain(
          'UNSUPPORTED_EXPORT_TAX_MODE',
        );
        expect(
          candidate.blockers.map((blocker) => blocker.message),
        ).not.toContain(
          'Margin-scheme export supports one vehicle line per document.',
        );
        expect(candidate.rows).toEqual([]);
      }
    },
  );
});

describe('marginScheme.tradeInAccount setting (AUT-4361)', () => {
  const stored = {
    marginScheme: {
      enabled: true,
      vatAccount: '1776',
      tradeInAccount: '3980',
    },
  };

  it('round-trips through the stored params', () => {
    const parsed = parseMarginSchemeSerializerParams(stored);

    expect(parsed).toEqual(stored.marginScheme);
    expect(
      serializeAccountingProfileSerializerParams({
        marginScheme: parsed!,
      }),
    ).toEqual(stored);
  });

  it('keeps the account on a partial patch and clears it on null', () => {
    expect(
      mergeAccountingProfileSerializerParams(stored, {
        marginScheme: { vatAccount: '1771' },
      }).marginScheme?.tradeInAccount,
    ).toBe('3980');
    expect(
      mergeAccountingProfileSerializerParams(stored, {
        marginScheme: { tradeInAccount: null },
      }).marginScheme,
    ).toEqual({ enabled: true, vatAccount: '1776' });
  });

  it('rejects a non-numeric account and names the field', () => {
    expect(() =>
      parseMarginSchemeSerializerParams({
        marginScheme: { ...stored.marginScheme, tradeInAccount: 'abc' },
      }),
    ).toThrow(
      'serializerParams.marginScheme.tradeInAccount must be 1 to 9 digits',
    );
  });
});

describe('accounting export of a standard-VAT sale with trade-in (AUT-4507)', () => {
  const standardAllocation = {
    ...allocation,
    sourceCategoryKey: 'vehicle_sale',
    revenueAccount: '8400',
    taxMode: 'STANDARD',
    taxRate: '19.00',
  };

  function standardInvoice() {
    const base = invoice([vehicle]);
    return {
      ...base,
      tax_mode: 'STANDARD',
      snapshot: {
        ...base.snapshot,
        tax_mode: 'STANDARD',
        margin: undefined,
        tax_breakdown: [{ rate: '19.00', net: '25210.08', tax: '4789.92' }],
        items: [
          {
            id: 'item-car',
            net: '25210.08',
            tax: '4789.92',
            gross: '30000.00',
            accounting_allocation: standardAllocation,
          },
        ],
        total_net: '25210.08',
        total_tax: '4789.92',
        total_gross: '30000.00',
        in_kind_offset: { description: 'Trade-in', amount: '8000.00' },
      },
      items: [{ id: 'item-car', accounting_snapshot: standardAllocation }],
    };
  }

  it('books the sale with full VAT and the trade-in, leaving the open amount on the debtor', async () => {
    const [candidate] = await load(datevRules, [standardInvoice()]);

    expect(candidate.blockers).toEqual([]);
    expect(bookings(candidate)).toEqual([
      ['S', '30000.00', '1400', '8400'],
      ['H', '8000.00', '1400', '3980'],
    ]);
    expect(candidate.rows.map((row) => [row.tax, row.taxRate])).toEqual([
      ['4789.92', '19.00'],
      ['0.00', '0.00'],
    ]);
    expect(debtorBalance(candidate)).toBe('22000.00');
    expect(datevLines(candidate)).toEqual([
      ['30000,00', '"S"', '1400', '8400'],
      ['8000,00', '"H"', '1400', '3980'],
    ]);
  });

  it('needs no margin scheme, only the trade-in account', async () => {
    const [candidate] = await load(
      allocationRulesForProfile(DATEV_CODE, {
        marginScheme: { enabled: false, tradeInAccount: '3980' },
      }),
      [standardInvoice()],
    );

    expect(candidate.blockers).toEqual([]);
    expect(debtorBalance(candidate)).toBe('22000.00');
  });

  it('names the setting when the trade-in account is missing', async () => {
    const [candidate] = await load(allocationRulesForProfile(DATEV_CODE, {}), [
      standardInvoice(),
    ]);

    expect(candidate.blockers.map((blocker) => blocker.code)).toEqual([
      'TRADE_IN_ACCOUNT_MISSING',
    ]);
    expect(candidate.rows).toEqual([]);
  });

  it.each(['ACP-RZL-AT-EUR-1', 'ACP-BMD-AT-EUR-1'])(
    '%s blocks the document instead of exporting it without the offset (ADR-0023)',
    async (profileCode) => {
      const [candidate] = await load(
        allocationRulesForProfile(profileCode, {}),
        [standardInvoice()],
      );

      expect(candidate.blockers.map((blocker) => blocker.message)).toContain(
        'Invoices with a trade-in are not supported by the active export profile.',
      );
      expect(candidate.rows).toEqual([]);
    },
  );
});
