import { describe, expect, it } from '@jest/globals';
import { Prisma } from '@prisma/client';
import {
  buildRzlAllocationRules,
  DATEV_ALLOCATION_RULES,
} from './accounting-export-allocation-rules.js';
import { loadAccountingExportCandidates } from './accounting-export-candidates.js';
import { withWritableSupplierNumber } from './accounting-export-supplier-numbers.js';
import type {
  AccountingExportCandidate,
  AccountingExportProfileSnapshot,
} from './accounting-export.types.js';
import { decodeDatevCsv } from './datev-csv.util.js';
import { serializeDatevBuchungsstapel } from './datev-serializer.js';
import { RZL_FIBU_EURO_PUBLIC_FIELD_NAMES } from './rzl-format.constants.js';
import { serializeRzlFibuImport } from './rzl-fibu-import.serializer.js';

const day = new Date('2026-03-10T00:00:00.000Z');
const money = (value: number) => new Prisma.Decimal(value);
const vendor = { id: 'v-1', name: 'Teile GmbH', account_number: '70001' };
const accounts = {
  supportsPurchaseInvoices: true,
  purchaseExpenseAccount: '3400',
  vehiclePurchaseStockAccount: '3200',
  vehiclePurchaseSellerAccount: '70000',
};
const steuercodes = { vat20: '20', vat13: '13', vat10: '10' };

const profile = (
  profileCode: string,
  serializerParams: Record<string, unknown> = {},
): AccountingExportProfileSnapshot => ({
  version: 1,
  profileCode,
  formatVersion: 'RZL-FIBU-IMPORT-EURO-1',
  chart: 'SKR03',
  accountLength: 4,
  advisorNumber: '1001',
  clientNumber: '1',
  fiscalYearStartMonth: 1,
  defaultDebtorAccount: '10000',
  serializerParams,
  isEnabled: true,
});

const PROFILES = {
  DATEV: {
    rate: 19,
    rules: { ...DATEV_ALLOCATION_RULES, ...accounts },
    fields: 125,
    numberField: 10,
    textField: 13,
    records: (rows: AccountingExportCandidate['rows']) =>
      decodeDatevCsv(
        serializeDatevBuchungsstapel({
          profile: profile('ACP-DATEV-DE-EUR-1'),
          dateFrom: '2026-03-01',
          dateTo: '2026-03-31',
          createdAt: day,
          rows,
        }).bytes,
      )
        .trimEnd()
        .split('\r\n')
        .slice(2),
  },
  RZL: {
    rate: 20,
    rules: { ...buildRzlAllocationRules(steuercodes), ...accounts },
    fields: RZL_FIBU_EURO_PUBLIC_FIELD_NAMES.length,
    numberField: RZL_FIBU_EURO_PUBLIC_FIELD_NAMES.indexOf('Belegnummer'),
    textField: RZL_FIBU_EURO_PUBLIC_FIELD_NAMES.indexOf('Buchungstext'),
    records: (rows: AccountingExportCandidate['rows']) =>
      serializeRzlFibuImport({
        profile: profile('ACP-RZL-AT-EUR-1', { rzl: { steuercodes } }),
        dateFrom: '2026-03-01',
        dateTo: '2026-03-31',
        createdAt: day,
        rows,
      })
        .csvText.trimEnd()
        .split(/\r?\n/),
  },
};

const billOf = (id: string, number: string, rate: number, sign: 1 | -1) => ({
  id,
  vendor_invoice_number: number,
  invoice_date: day,
  total_amount: money(sign * (100 + rate)),
  legal_entity_id: 'le-1',
  vendor,
  lines: [
    {
      id: `${id}-line`,
      quantity: money(sign),
      unit_price: money(100),
      tax_rate: money(rate),
      tax_code: 'DOMESTIC',
      line_total: money(sign * (100 + rate)),
      purchase_order_item: null,
    },
  ],
});

/** A bill, its counter-entry, a supplier credit for it and a car purchase, all with the same number. */
function databaseWith(number: string, rate: number) {
  const tables: Record<string, unknown> = {
    site: { findMany: async () => [{ id: 'site-1', legal_entity_id: 'le-1' }] },
    legalEntity: { findMany: async () => [{ id: 'le-1' }] },
    purchaseInvoice: {
      findMany: async (args: { select?: { vendor_invoice_number?: true } }) =>
        args.select?.vendor_invoice_number
          ? [
              billOf('bill', number, rate, 1),
              billOf('counter', `STORNO-${number}`, rate, -1),
            ]
          : [],
    },
    vendorCreditNote: {
      findMany: async () => [
        {
          id: 'credit',
          credit_number: number,
          credit_date: day,
          posting_date: null,
          total_amount: money(100 + rate),
          tax_rate: money(rate),
          tax_code: 'DOMESTIC',
          export_tax_rate: null,
          legal_entity_id: 'le-1',
          vendor,
          cost_type: null,
          cost_type_chosen: false,
          return_credits: [],
          purchase_invoice: { vendor_invoice_number: number, lines: [] },
        },
      ],
    },
    vehiclePurchase: {
      findMany: async (args: { where: Prisma.VehiclePurchaseWhereInput }) =>
        args.where.received_at && args.where.site_id
          ? [
              {
                id: 'car',
                purchase_number: number,
                acquisition_kind: 'DIRECT',
                purchase_price: money(1000),
                tax_basis: null,
                received_at: day,
                payable_cancelled_at: null,
                export_booked_at: null,
                export_reversed_at: null,
                site_id: 'site-1',
                vendor_id: null,
                seller_invoice_number: null,
                trade_in_revaluations: [],
                vendor: null,
                loan: null,
                trade_in_sales: [],
                customer: null,
              },
            ]
          : [],
    },
  };
  return new Proxy(tables, {
    get: (target, model: string) =>
      target[model] ?? { findMany: async () => [] },
  }) as unknown as Parameters<typeof loadAccountingExportCandidates>[0];
}

const load = (name: keyof typeof PROFILES, number: string) =>
  loadAccountingExportCandidates(
    databaseWith(number, PROFILES[name].rate),
    'tenant-1',
    'le-1',
    new Date('2026-03-01T00:00:00.000Z'),
    new Date('2026-03-31T00:00:00.000Z'),
    PROFILES[name].rules,
  );

const NUMBERS = [
  ['M;1', 'M-1'],
  ['M"2', 'M-2'],
  ['-77', '77'],
  ['=1', '1'],
  ['M\u01423', 'M-3'],
  ['M\u{1F697}4', 'M--4'],
  ['M\uFFFD5', 'M-5'],
] as const;

const PROFILE_NAMES = ['DATEV', 'RZL'] as const;
const CASES = PROFILE_NAMES.flatMap((name) =>
  NUMBERS.map(([number, written]) => [name, number, written] as const),
);

describe('supplier numbers the file cannot carry (AUT-4884)', () => {
  it.each(CASES)('%s exports %s as %s', async (name, number, written) => {
    const { records, fields, numberField, textField } = PROFILES[name];
    const candidates = await load(name, number);

    expect(
      Object.fromEntries(
        candidates.map(({ id, number: shown, numberInFile, blockers }) => [
          id,
          { shown, numberInFile, blockers },
        ]),
      ),
    ).toMatchObject({
      bill: { shown: number, numberInFile: written, blockers: [] },
      credit: { shown: number, numberInFile: written, blockers: [] },
      car: { shown: number, numberInFile: written, blockers: [] },
      counter: { shown: `STORNO-${number}`, blockers: [] },
    });

    const written4 = candidates.flatMap(
      (candidate) => records(candidate.rows)[0],
    );
    const split = written4.map((record) =>
      record.split(';').map((field) => field.replace(/^"|"$/g, '')),
    );
    expect(split.map((record) => record.length)).toEqual(Array(4).fill(fields));
    expect(split.flat().filter((field) => /^[=+\-@]/.test(field))).toEqual([]);
    expect(split.map((record) => record[numberField]).sort()).toEqual(
      [written, written, written, expect.stringMatching(/^STORNO-/)].sort(),
    );
    expect(split.map((record) => record[textField])).toEqual(
      expect.arrayContaining([
        `ER ${written}`,
        `GS ${written}`,
        `FZ ${written}`,
      ]),
    );
  });

  it.each(PROFILE_NAMES)('%s keeps a writable number', async (name) => {
    const candidates = await load(name, 'RE 2026/Ü_1-é');

    expect(candidates).toHaveLength(4);
    for (const candidate of candidates) {
      expect(candidate.numberInFile).toBeUndefined();
      expect(candidate.rows[0].documentNumber).toBe(candidate.number);
    }
  });

  it.each([
    ['= =', /^[0-9A-F]{8}$/],
    ['\u0416'.repeat(61), /^[0-9A-F]{8}$/],
    [`=${'9'.repeat(70)}`, /^9{70}$/],
    ['\u1E9E1;', /^SS1-$/],
  ])('never leaves %s empty or reading like a formula', (number, expected) => {
    const { rows } = withWritableSupplierNumber(
      {
        number,
        rows: [{ documentNumber: number, bookingText: number.slice(0, 60) }],
      } as AccountingExportCandidate,
      DATEV_ALLOCATION_RULES,
    );

    expect(rows[0].documentNumber).toMatch(expected);
    expect(DATEV_ALLOCATION_RULES.textRule(rows[0].bookingText)).toBe(true);
  });
});
