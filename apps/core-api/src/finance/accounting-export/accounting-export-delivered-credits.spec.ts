import { describe, expect, it } from '@jest/globals';
import { Prisma } from '@prisma/client';
import { allocateCreditLineAmounts } from '../../credit-notes/credit-note-allocation.js';
import {
  applyOriginalLineSigns,
  buildCreditNoteLineSnapshot,
  buildCreditNoteSnapshot,
  extractOriginalLineSnapshots,
} from '../../credit-notes/credit-note-snapshot.js';
import type { InvoiceSnapshotV2 } from '../../invoices/invoice-snapshot-v2.js';
import { allocationRulesForProfile } from './accounting-export-allocation-rules.js';
import {
  buildCreditRows,
  buildInvoiceRows,
} from './accounting-export-booking-rows.js';
import {
  collectBlockersForCreditNote,
  loadAccountingExportCandidates,
} from './accounting-export-candidates.js';
import { groupBookingRows } from './accounting-export-row-grouping.js';
import type { AccountingExportBookingRow } from './accounting-export.types.js';
import { serializeDatevBuchungsstapel } from './datev-serializer.js';

const REVENUE = '8200';
const TRADE_IN = '1592';
const VAT = '1776';

const allocation = {
  profileCode: 'ACP-DATEV-DE-EUR-1',
  profileVersion: 1,
  sourceCategoryKey: 'vehicle_margin',
  sourceCategoryLabel: 'Used cars',
  revenueAccount: REVENUE,
  debtorAccount: '10000',
  taxMode: 'MARGIN_SCHEME',
  taxRate: '0.00',
  taxTreatment: 'automatic',
  buKey: null,
  countryIso: 'DE',
  currency: 'EUR',
};

const item = (id: string, gross: string) => ({
  id,
  description: id,
  quantity: '1.000',
  unit_price: gross,
  tax_rate: '0.00',
  line_discount_type: null,
  line_discount_value: null,
  net: gross,
  tax: '0.00',
  gross,
  revenue_group_name: null,
  accounting_allocation: allocation,
});

type Lines = Record<string, string>;

const CAR_AND_DOWN_PAYMENT: Lines = { car: '5000.00', dp: '-1000.00' };

/** A margin final invoice; every line named `dp…` deducts a down payment. */
function finalInvoice(lines: Lines, inKindOffset?: string) {
  const total = Object.values(lines)
    .reduce((sum, gross) => sum.add(gross), new Prisma.Decimal(0))
    .toFixed(2);
  return {
    schema_version: 2,
    document_kind: 'INVOICE',
    site_id: 'site-1',
    legal_entity_id: 'le-1',
    currency: 'EUR',
    tax_mode: 'MARGIN_SCHEME',
    margin: { margin_tax: '100.00' },
    date: '2027-02-20',
    items: Object.entries(lines).map(([id, gross]) => item(id, gross)),
    down_payments: Object.keys(lines)
      .filter((id) => id.startsWith('dp'))
      .map((id) => ({ line_id: id })),
    ...(inKindOffset
      ? { in_kind_offset: { description: 'Trade-in', amount: inKindOffset } }
      : {}),
    tax_breakdown: [],
    total_net: total,
    total_tax: '0.00',
    total_gross: total,
    customer: { first_name: 'Max', last_name: 'Muster' },
    seller: { name: 'Garage GmbH' },
    snapshot_created_at: '2027-02-20T10:00:00.000Z',
    vehicle: null,
    notes: null,
  } as unknown as InvoiceSnapshotV2;
}

/** The full credit note as the credit note service stores it: every line runs through the real snapshot functions. */
function creditSnapshotOf(original: InvoiceSnapshotV2) {
  return buildCreditNoteSnapshot({
    originalSnapshot: original,
    originalInvoiceId: 'inv-1',
    originalInvoiceNumber: 'RE-1',
    originalInvoiceDate: new Date('2027-02-20'),
    reason: 'Return',
    creditDate: new Date('2027-03-02T10:00:00Z'),
    committedAt: new Date('2027-03-02T10:00:00Z'),
    isFullCredit: true,
    lineSnapshots: extractOriginalLineSnapshots(original).map((line) => {
      const source = original.items.find(({ id }) => id === line.id)!;
      const amounts = allocateCreditLineAmounts({
        original: line,
        creditQuantity: line.quantity,
        priorCredits: [],
      });
      return buildCreditNoteLineSnapshot({
        originalItemId: line.id,
        originalSnapshotItem: source,
        ...applyOriginalLineSigns(source, amounts),
      });
    }),
  });
}

function creditNoteOf(lines: Lines) {
  const original = finalInvoice(lines);
  return {
    id: 'cn-1',
    credit_number: 'GS-1',
    snapshot: creditSnapshotOf(original),
    original_invoice: { snapshot: original },
  };
}

const rulesWith = (tradeInAccount?: string) =>
  allocationRulesForProfile('ACP-DATEV-DE-EUR-1', {
    marginScheme: { enabled: true, vatAccount: VAT, tradeInAccount },
  });

const bookings = (rows: AccountingExportBookingRow[]) =>
  rows.map((row) => `${row.polarity} ${row.gross} ${row.revenueAccount}`);

describe('credit note of a margin final invoice with a down payment (AUT-4882)', () => {
  it('books the down payment back on the account the final invoice used', () => {
    const rules = rulesWith(TRADE_IN);
    const snapshot = finalInvoice(CAR_AND_DOWN_PAYMENT);
    const invoice = {
      id: 'inv-1',
      invoice_number: 'RE-1',
      snapshot,
      items: snapshot.items.map(({ id }) => ({
        id,
        accounting_snapshot: allocation,
      })),
    };

    expect(bookings(buildInvoiceRows(invoice, '2027-02-20', rules))).toEqual([
      `S 4900.00 ${REVENUE}`,
      `S 100.00 ${VAT}`,
      `H 1000.00 ${REVENUE}`,
    ]);
    expect(
      bookings(buildCreditRows(creditNoteOf(CAR_AND_DOWN_PAYMENT), rules)),
    ).toEqual([
      `H 4900.00 ${REVENUE}`,
      `H 100.00 ${VAT}`,
      `S 1000.00 ${REVENUE}`,
    ]);
  });

  it.each([
    [
      'a trade-in line',
      { car: '5000.00', tradeIn: '-2000.00' },
      [`S 2000.00 ${TRADE_IN}`],
    ],
    [
      'a down payment and a trade-in line',
      { car: '5000.00', dp: '-1000.00', tradeIn: '-2000.00' },
      [`S 1000.00 ${REVENUE}`, `S 2000.00 ${TRADE_IN}`],
    ],
    [
      'two down payments',
      { car: '5000.00', dp1: '-1000.00', dp2: '-500.00' },
      [`S 1000.00 ${REVENUE}`, `S 500.00 ${REVENUE}`],
    ],
  ])('books %s without a blocker', (_name, lines, expected) => {
    const creditNote = creditNoteOf(lines);
    const rules = rulesWith(TRADE_IN);

    expect(collectBlockersForCreditNote(creditNote, rules)).toEqual([]);
    expect(
      bookings(buildCreditRows(creditNote, rules)).filter((row) =>
        row.startsWith('S'),
      ),
    ).toEqual(expected);
  });

  it('books a sale with a down payment and a traded-in car on both accounts', () => {
    const snapshot = finalInvoice(CAR_AND_DOWN_PAYMENT, '2000.00');
    const rows = buildInvoiceRows(
      {
        id: 'inv-1',
        invoice_number: 'RE-1',
        snapshot,
        items: snapshot.items.map(({ id }) => ({
          id,
          accounting_snapshot: allocation,
        })),
      },
      '2027-02-20',
      rulesWith(TRADE_IN),
    );

    expect(bookings(rows).filter((row) => row.startsWith('H'))).toEqual([
      `H 1000.00 ${REVENUE}`,
      `H 2000.00 ${TRADE_IN}`,
    ]);
  });

  it('asks for the trade-in account only when a car was traded in', () => {
    const codes = (lines: Lines) =>
      collectBlockersForCreditNote(creditNoteOf(lines), rulesWith()).map(
        ({ code }) => code,
      );

    expect(codes(CAR_AND_DOWN_PAYMENT)).toEqual([]);
    expect(codes({ ...CAR_AND_DOWN_PAYMENT, tradeIn: '-2000.00' })).toEqual([
      'TRADE_IN_ACCOUNT_MISSING',
    ]);
  });
});

describe('reversal of such a credit note (AUT-4882)', () => {
  /** The DATEV file that holds the credit note, with the down payment on this account. */
  function fileWith(
    account: string,
    creditNote: ReturnType<typeof creditNoteOf>,
  ): Buffer {
    const rows = buildCreditRows(creditNote, rulesWith(TRADE_IN)).map((row) =>
      row.lineId === 'dp' ? { ...row, revenueAccount: account } : row,
    );
    const other = rows.map((row) => ({
      ...row,
      documentNumber: 'GS-2',
      bookingText: 'Gutschrift GS-2 zu RE-2',
      revenueAccount: '9999',
    }));
    return serializeDatevBuchungsstapel({
      profile: { accountLength: 4 } as never,
      dateFrom: '2027-03-01',
      dateTo: '2027-03-31',
      createdAt: new Date('2027-04-01T08:00:00Z'),
      rows: groupBookingRows([...other, ...rows], null),
    }).bytes;
  }

  type Run = { account: string; withdrawn?: boolean };

  async function reversalRows(run?: Run, tradeInAccount = TRADE_IN) {
    const creditNote = {
      ...creditNoteOf(CAR_AND_DOWN_PAYMENT),
      status: 'REVERSED',
      site_id: 'site-1',
      date: new Date('2027-03-02T10:00:00Z'),
      total_gross: new Prisma.Decimal('4000.00'),
      original_invoice_id: 'inv-1',
      reversal_number: 'ST-1',
      reversal_date: new Date('2027-04-05T10:00:00Z'),
      reversal_snapshot: {},
      items: [],
    };
    const runs = run
      ? [
          {
            document_manifest: [{ id: 'cn-1', kind: 'CREDIT_NOTE' }],
            file_bytes: fileWith(run.account, creditNote),
            date_from: new Date('2027-03-01'),
            date_to: new Date('2027-03-31'),
            createdAt: new Date('2027-04-01T08:00:00Z'),
            withdrawn_at: run.withdrawn ? new Date('2027-04-02') : null,
            profile_snapshot: null,
          },
        ]
      : [];
    const tables: Record<string, (args: any) => unknown[]> = {
      // Answers like the database: asked for runs that still count, it leaves out the taken back ones.
      accountingExport: ({ where }) =>
        runs.filter(
          ({ withdrawn_at }) => where.withdrawn_at !== null || !withdrawn_at,
        ),
      creditNote: () => [creditNote],
    };
    const prisma = new Proxy(
      {},
      {
        get: (_target, model: string) => ({
          findMany: async (args: unknown) => tables[model]?.(args) ?? [],
        }),
      },
    );
    const candidates = await loadAccountingExportCandidates(
      prisma as never,
      'tenant-1',
      'le-1',
      new Date('2027-04-01'),
      new Date('2027-04-30'),
      rulesWith(tradeInAccount),
    );
    return bookings(
      candidates.find(({ kind }) => kind === 'CREDIT_NOTE_REVERSAL')!.rows,
    );
  }

  const mirrored = (account: string) => [
    `S 4900.00 ${REVENUE}`,
    `S 100.00 ${VAT}`,
    `H 1000.00 ${account}`,
  ];

  it.each<[string, Run | undefined, string]>([
    ['is in no file', undefined, REVENUE],
    ['was delivered on the revenue account', { account: REVENUE }, REVENUE],
    ['was delivered on the trade-in account', { account: TRADE_IN }, TRADE_IN],
    [
      'is only in a run that was taken back',
      { account: TRADE_IN, withdrawn: true },
      REVENUE,
    ],
  ])(
    'WHEN the credit note %s THEN its rows are mirrored',
    async (_name, run, account) => {
      expect(await reversalRows(run)).toEqual(mirrored(account));
    },
  );

  it('takes back the trade-in account of the file after the setting changed', async () => {
    expect(await reversalRows({ account: TRADE_IN }, '1595')).toEqual(
      mirrored(TRADE_IN),
    );
  });
});
