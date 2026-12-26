import { describe, expect, it } from '@jest/globals';
import { PaymentMethod, PaymentStatus, Prisma } from '@prisma/client';
import { allocationRulesForProfile } from './accounting-export-allocation-rules.js';
import { buildCreditRows } from './accounting-export-booking-rows.js';
import {
  buildManifestDocuments,
  collectBlockersForCreditNote,
  loadAccountingExportCandidates,
} from './accounting-export-candidates.js';
import { diffExportManifest } from './accounting-export-changes.js';
import {
  bookDownPayment,
  listDownPaymentSiteIds,
} from './accounting-export-down-payments.js';

const money = (value: string) => new Prisma.Decimal(value);
const at = (day: string) => new Date(`${day}T10:00:00.000Z`);

const allocation = {
  profileCode: 'ACP-RZL-AT-EUR-1',
  profileVersion: 1,
  sourceCategoryKey: 'sales',
  sourceCategoryLabel: 'Sales',
  revenueAccount: '4000',
  debtorAccount: '20000',
  taxMode: 'STANDARD',
  taxRate: '20.00',
  taxTreatment: 'automatic',
  buKey: null,
  countryIso: 'AT',
  currency: 'EUR',
};

const line = {
  id: 'l1',
  description: 'Anzahlung',
  quantity: '1.000',
  unit_price: '1250.00',
  tax_rate: '20.00',
  line_discount_type: null,
  line_discount_value: null,
  net: '1250.00',
  tax: '250.00',
  gross: '1500.00',
  revenue_group_name: 'Sales',
  accounting_allocation: allocation,
};

const party = {
  country_iso: 'AT',
  address_street: 'Str 1',
  address_line2: null,
  address_zip: '1010',
  address_city: 'Wien',
  email: null,
  phone: null,
  vat_id: null,
};

function snapshot(kind: 'INVOICE' | 'CREDIT_NOTE', date: string) {
  return {
    schema_version: 2,
    document_kind: kind,
    template_version: 'invoice-pdf-v1',
    country_profile_version: 'legal-invoicing-v1',
    site_id: 'site-1',
    legal_entity_id: 'le-1',
    currency: 'EUR',
    seller: {
      ...party,
      name: 'Garage GmbH',
      tax_number: null,
      iban: null,
      bic: null,
      bank_name: null,
      registration_number: null,
      registration_court: null,
      representatives: null,
    },
    customer: {
      ...party,
      type: 'PRIVATE',
      company_name: null,
      first_name: 'Max',
      last_name: 'Muster',
      address_country: 'AT',
    },
    vehicle: null,
    date,
    due_date: date,
    supply_date_from: date,
    supply_date_to: date,
    payment_terms: { days: 0, text: null },
    items: [line],
    tax_breakdown: [
      { rate: '20.00', net: '1250.00', tax: '250.00', gross: '1500.00' },
    ],
    total_net: '1250.00',
    total_tax: '250.00',
    total_gross: '1500.00',
    notes: null,
    tax_mode: 'STANDARD',
    down_payment: true,
    snapshot_created_at: `${date}T10:00:00.000Z`,
    original_document: { number: 'RE-1' },
  };
}

type Receipt = {
  amount: string;
  on: string;
  reversedOn?: string;
  /** The day it was recorded, when that is later than its value day. */
  recordedOn?: string;
};

/** An earlier export run of one month. */
type Run = { month: Month; createdOn: string; withdrawnOn?: string };

/** A down payment invoice of 1,500 dated 31 January, with these receipts and optionally a credit of this amount. */
function world(
  receipts: Receipt[],
  credit?: { gross: string; on: string },
  runs: Run[] = [],
) {
  const invoice = {
    id: 'inv-1',
    invoice_number: 'RE-1',
    status: 'FINALIZED',
    site_id: 'site-1',
    legal_entity_id: 'le-1',
    currency: 'EUR',
    tax_mode: 'STANDARD',
    date: at('2027-01-31'),
    total_gross: money('1500.00'),
    snapshot: snapshot('INVOICE', '2027-01-31'),
    items: [{ id: 'l1', position: 0, accounting_snapshot: allocation }],
    customer: { company_name: null, first_name: 'Max', last_name: 'Muster' },
  };
  const payments = receipts.map((receipt, index) => ({
    id: `pay-${index}`,
    site_id: 'site-1',
    status: receipt.reversedOn ? PaymentStatus.REVERSED : PaymentStatus.SETTLED,
    method: PaymentMethod.BANK_TRANSFER,
    amount: money(receipt.amount),
    currency: 'EUR',
    createdAt: at(receipt.recordedOn ?? receipt.on),
    updatedAt: at(receipt.reversedOn ?? receipt.on),
    transfer_date: at(receipt.on),
    external_receipt_date: null,
    reversed_at: receipt.reversedOn ? at(receipt.reversedOn) : null,
    bank_reversed_at: null,
    reversed_on: receipt.reversedOn ? at(receipt.reversedOn) : null,
    booked_on: null,
    bank_transaction: null,
    fiscal_receipts: [],
    export_booked_at: null,
    export_booked_account: null,
    export_reversed_at: null,
    invoice,
  }));
  const note = credit && {
    id: 'cn-1',
    credit_number: 'GS-1',
    original_invoice_id: 'inv-1',
    status: 'FINALIZED',
    site_id: 'site-1',
    date: at(credit.on),
    total_gross: money(credit.gross),
    reversal_date: null,
    reversal_number: null,
    reversal_snapshot: null,
    snapshot: {
      ...snapshot('CREDIT_NOTE', credit.on),
      items: [{ ...line, id: 'c1' }],
    },
    items: [],
    original_invoice: { down_payment: { id: 'dp-1' } },
  };
  const tables: Record<string, (args: any) => unknown[]> = {
    // Answers like the database: asked for runs that still count, it leaves out the taken back ones.
    accountingExport: (args) =>
      runs
        .filter((run) => args.where.withdrawn_at !== null || !run.withdrawnOn)
        .map((run) => ({
          date_from: new Date(Date.UTC(2027, run.month - 1, 1)),
          date_to: new Date(Date.UTC(2027, run.month, 0)),
          createdAt: at(run.createdOn),
          withdrawn_at: run.withdrawnOn ? at(run.withdrawnOn) : null,
          profile_snapshot: null,
          document_manifest: [],
        })),
    site: () => [{ id: 'site-1' }],
    payment: () => payments,
    invoiceDownPayment: () => [
      { invoice_id: 'inv-1', invoice: { total_gross: money('1500.00') } },
    ],
    // Answers like the database: the filter leaves out write-offs of down payment invoices.
    invoiceWriteOff: (args) =>
      args.where.invoice?.down_payment
        ? []
        : [{ id: 'wo-1', booked_on: at('2027-02-10') }],
    invoice: (args) => (args.where.id ? [invoice] : []),
    creditNote: () => (note ? [note] : []),
  };
  return new Proxy(
    {},
    {
      get: (_target, model: string) => ({
        findMany: async (args: unknown) => tables[model]?.(args) ?? [],
      }),
    },
  );
}

type Month = 1 | 2 | 3;

function candidatesOf(prisma: object, from: Month, to: Month) {
  return loadAccountingExportCandidates(
    prisma as never,
    'tenant-1',
    'le-1',
    new Date(Date.UTC(2027, from - 1, 1)),
    new Date(Date.UTC(2027, to, 0)),
    allocationRulesForProfile('ACP-RZL-AT-EUR-1', {
      rzl: { steuercodes: { vat20: '20' } },
    }),
  );
}

async function exported(prisma: object, from: Month, to: Month = from) {
  const candidates = await candidatesOf(prisma, from, to);
  return candidates
    .filter((c) => c.kind === 'INVOICE' || c.kind === 'CREDIT_NOTE')
    .map((c) => ({
      kind: c.kind,
      blockers: c.blockers,
      date: c.date,
      rows: c.rows.map((row) => [
        row.polarity,
        row.gross,
        row.tax,
        row.taxPeriodDate,
      ]),
    }));
}

describe('export of down payments (AUT-3338)', () => {
  it('books an invoice of January that was paid in February in February, tax period included', async () => {
    const prisma = world([{ amount: '1500.00', on: '2027-02-10' }]);

    expect(await exported(prisma, 1)).toEqual([]);
    expect(await exported(prisma, 2)).toEqual([
      {
        kind: 'INVOICE',
        blockers: [],
        date: '2027-02-10',
        rows: [['S', '1500.00', '250.00', '2027-02-10']],
      },
    ]);
  });

  it('books a payment in two parts with each part in its month', async () => {
    const prisma = world([
      { amount: '500.00', on: '2027-02-10' },
      { amount: '1000.00', on: '2027-03-05' },
    ]);

    expect((await exported(prisma, 2))[0].rows).toEqual([
      ['S', '500.00', '83.33', '2027-02-10'],
    ]);
    expect((await exported(prisma, 3))[0].rows).toEqual([
      ['S', '1000.00', '166.67', '2027-03-05'],
    ]);
  });

  it.each([
    ['still counts', undefined],
    ['was taken back after the recording', '2027-03-25'],
  ])(
    'AUT-4672: keeps the booking day of a late receipt when the run before it %s',
    async (_name, withdrawnOn) => {
      const prisma = world(
        [
          { amount: '500.00', on: '2027-02-10' },
          { amount: '500.00', on: '2027-02-10', recordedOn: '2027-03-20' },
        ],
        undefined,
        [{ month: 2, createdOn: '2027-03-01', withdrawnOn }],
      );
      const money = async (month: Month) =>
        (await exported(prisma, month)).map((c) => [c.date, c.rows[0][1]]);

      expect(await money(2)).toEqual([['2027-02-10', '500.00']]);
      expect(await money(3)).toEqual([['2027-03-20', '500.00']]);
    },
  );

  it('AUT-4672: books a receipt recorded after the run was taken back on its value day', async () => {
    const prisma = world(
      [{ amount: '500.00', on: '2027-02-10', recordedOn: '2027-03-20' }],
      undefined,
      [{ month: 2, createdOn: '2027-03-01', withdrawnOn: '2027-03-05' }],
    );

    expect((await exported(prisma, 2)).map((c) => c.date)).toEqual([
      '2027-02-10',
    ]);
    expect(await exported(prisma, 3)).toEqual([]);
  });

  it('takes back only the 500 that were received when the whole invoice is credited', async () => {
    const prisma = world([{ amount: '500.00', on: '2027-02-10' }], {
      gross: '1500.00',
      on: '2027-03-02',
    });

    expect(await exported(prisma, 3)).toEqual([
      {
        kind: 'CREDIT_NOTE',
        blockers: [],
        date: '2027-03-02',
        rows: [['H', '500.00', '83.33', '2027-03-02']],
      },
    ]);
  });

  it('takes back nothing when the transfer was reversed before the credit', async () => {
    const prisma = world(
      [{ amount: '1500.00', on: '2027-02-10', reversedOn: '2027-02-20' }],
      { gross: '1500.00', on: '2027-03-02' },
    );

    expect(await exported(prisma, 3)).toEqual([]);
  });

  it('books both months of a single export with their own days', async () => {
    const prisma = world([
      { amount: '500.00', on: '2027-02-10' },
      { amount: '1000.00', on: '2027-03-05' },
    ]);

    const quarter = await exported(prisma, 1, 3);

    expect(quarter.map((c) => [c.date, c.rows])).toEqual([
      ['2027-02-10', [['S', '500.00', '83.33', '2027-02-10']]],
      ['2027-03-05', [['S', '1000.00', '166.67', '2027-03-05']]],
    ]);
  });

  it('lists each month with the money it booked in the run documents', async () => {
    const prisma = world([
      { amount: '500.00', on: '2027-02-10' },
      { amount: '1000.00', on: '2027-03-05' },
    ]);
    const manifest = buildManifestDocuments(await candidatesOf(prisma, 2, 3));

    expect(
      manifest
        .filter((entry) => entry.kind === 'INVOICE')
        .map((entry) => [entry.date, entry.bookedGross]),
    ).toEqual([
      ['2027-02-10', '500.00'],
      ['2027-03-05', '1000.00'],
    ]);
  });

  it('finds each month again when runs are compared over a longer span', async () => {
    const prisma = world([
      { amount: '500.00', on: '2027-02-10' },
      { amount: '1000.00', on: '2027-03-05' },
    ]);
    const load = (from: 1 | 2 | 3, to: 1 | 2 | 3) =>
      candidatesOf(prisma, from, to);
    const manifest = buildManifestDocuments(await load(2, 2));

    const span = (await load(1, 3)).filter((c) => c.date < '2027-03-01');

    expect(diffExportManifest(manifest, span, new Set(['site-1']))).toEqual({
      added: [],
      changed: [],
      cancelled: [],
    });
  });

  it('takes the VAT back once when the transfer is reversed after the credit note', async () => {
    const prisma = world(
      [{ amount: '1500.00', on: '2027-02-10', reversedOn: '2027-03-20' }],
      { gross: '1500.00', on: '2027-02-20' },
    );

    expect((await exported(prisma, 2)).map((c) => [c.kind, c.rows])).toEqual([
      ['INVOICE', [['S', '1500.00', '250.00', '2027-02-10']]],
      ['CREDIT_NOTE', [['H', '1500.00', '250.00', '2027-02-20']]],
    ]);
    expect(await exported(prisma, 3)).toEqual([]);
  });

  it('books no Skonto write-off of a down payment, whose unpaid part was never booked', async () => {
    const prisma = world([{ amount: '1455.00', on: '2027-02-10' }]);

    const all = await candidatesOf(prisma, 2, 2);

    expect(
      all
        .filter((c) => c.kind === 'INVOICE' || c.kind === 'WRITE_OFF')
        .map((c) => [c.kind, c.grossTotal]),
    ).toEqual([['INVOICE', '1455.00']]);
  });

  it('names the site that received a down payment on an older invoice', async () => {
    const prisma = world([{ amount: '500.00', on: '2027-02-10' }]);
    const sites = (month: 1 | 2) =>
      listDownPaymentSiteIds(
        prisma as never,
        'tenant-1',
        'le-1',
        new Date(Date.UTC(2027, month - 1, 1)),
        new Date(Date.UTC(2027, month, 0)),
      );

    expect(await sites(2)).toEqual(['site-1']);
    expect(await sites(1)).toEqual([]);
  });

  it.each([
    ['nothing paid', [], [['1500', 1]], [], ['0/0']],
    ['fully paid', ['1500'], [['1500', 1]], ['1500'], ['1500/0']],
    [
      'the unpaid part is credited first',
      ['500'],
      [
        ['1000', 1],
        ['500', 2],
      ],
      ['500'],
      ['0/0', '500/0'],
    ],
    ['overpaid', ['1600'], [['1500', 1]], ['1500'], ['1500/0']],
    [
      'the credit is reversed again',
      ['1500'],
      [['1500', 1, 2]],
      ['1500'],
      ['1500/1500'],
    ],
  ] as const)('%s', (_name, paid, credits, booked, shares) => {
    const result = bookDownPayment(
      money('1500'),
      paid.map((amount) => ({ day: '2027-03-01', amount: money(amount) })),
      credits.map(([gross, day, reversed], index) => ({
        id: `cn-${index}`,
        total_gross: money(gross),
        date: at(`2027-03-0${day}`),
        credit_number: `GS-${index}`,
        reversal_date: reversed ? at(`2027-03-0${reversed}`) : null,
      })),
    );

    expect(result.receipts.map((r) => String(r.amount))).toEqual(booked);
    expect(
      [...result.credits.values()].map(
        (s) => `${String(s.taken)}/${String(s.restored)}`,
      ),
    ).toEqual(shares);
  });
});

describe('credit of a margin final invoice with a deduction (AUT-3338)', () => {
  it('books the car with its margin VAT and the deduction as a plain reversal, without blockers', () => {
    const margin = {
      ...allocation,
      profileCode: 'ACP-DATEV-DE-EUR-1',
      countryIso: 'DE',
      taxMode: 'MARGIN_SCHEME',
      taxRate: '0.00',
    };
    const item = (id: string, gross: string) => ({
      ...line,
      id,
      original_item_id: id,
      net: gross,
      tax: '0.00',
      gross,
      accounting_allocation: margin,
    });
    const creditNote = {
      id: 'cn-1',
      credit_number: 'GS-1',
      snapshot: {
        ...snapshot('CREDIT_NOTE', '2027-03-02'),
        tax_mode: 'MARGIN_SCHEME',
        margin: { margin_tax: '100.00' },
        items: [item('car', '4800.00'), item('dp', '-2400.00')],
      },
      original_invoice: {
        snapshot: { down_payments: [{ line_id: 'dp' }] },
      },
    };
    const rules = allocationRulesForProfile('ACP-DATEV-DE-EUR-1', {
      marginScheme: { enabled: true, vatAccount: '1776' },
    });

    expect(collectBlockersForCreditNote(creditNote, rules)).toEqual([]);
    expect(
      buildCreditRows(creditNote, rules).map((row) => [
        row.polarity,
        row.gross,
        row.tax,
      ]),
    ).toEqual([
      ['H', '4700.00', '0.00'],
      ['H', '100.00', '100.00'],
      ['S', '2400.00', '0.00'],
    ]);
  });
});
