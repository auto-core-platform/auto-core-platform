import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { Prisma } from '@prisma/client';
import { allocationRulesForProfile } from './accounting-export-allocation-rules.js';
import { loadAccountingExportCandidates } from './accounting-export-candidates.js';
import { groupBookingRows } from './accounting-export-row-grouping.js';
import { resolveAccountingExportSerializer } from './accounting-export-serializer.registry.js';
import type { AccountingExportProfileSnapshot } from './accounting-export.types.js';
import {
  exportFileFormat,
  readWrittenRows,
} from './accounting-export-written-rows.js';

const DATEV = 'ACP-DATEV-DE-EUR-1';
const RZL = 'ACP-RZL-AT-EUR-1';
const BMD = 'ACP-BMD-AT-EUR-1';
const FORMAT_VERSION: Record<string, string> = {
  [DATEV]: 'EXTF-700-21-13',
  [RZL]: 'RZL-FIBU-IMPORT-EURO-1',
  [BMD]: 'BMD-NTCS-ASCII-IMPORT-ACP-DRAFT-1',
};

const RELEASE_FLAGS = [
  'ACCOUNTING_EXPORT_RZL_SERIALIZER_ENABLED',
  'ACCOUNTING_EXPORT_BMD_SERIALIZER_ENABLED',
];
beforeAll(() => RELEASE_FLAGS.forEach((flag) => (process.env[flag] = 'true')));
afterAll(() => RELEASE_FLAGS.forEach((flag) => delete process.env[flag]));

const MARCH = ['2027-03-01', '2027-03-31'] as const;
const APRIL = ['2027-04-01', '2027-04-30'] as const;

type Params = Record<string, unknown>;
type Table = Record<string, any>[];

/** A date column of the query's range, or any row when the query does not ask for it. */
const inRange = (value: unknown, range?: { gte: Date; lt: Date }) =>
  !range || (value instanceof Date && value >= range.gte && value < range.lt);

/** The books of one company: `deliver` writes a file the way the service does, `next` shows what is still open. */
function books(
  profileCode: string,
  params: Params,
  data: Record<string, Table>,
) {
  const profile = { code: profileCode, params };
  const runs: Record<string, any>[] = [];
  const tables: Record<string, (where: any) => Table> = {
    site: () => [{ id: 'site-1' }],
    legalEntity: () => [{ id: 'le-1' }],
    accountingExport: () => runs.filter((run) => !run.withdrawn_at),
    invoice: ({ date }) =>
      (data.invoice ?? []).filter((row) => inRange(row.date, date)),
    creditNote: ({ OR }) =>
      (data.creditNote ?? []).filter(
        (row) =>
          inRange(row.date, OR?.[0].date) ||
          inRange(row.reversal_date, OR?.[1].reversal_date),
      ),
    purchaseInvoice: ({ status, OR, id }) =>
      (data.purchaseInvoice ?? []).filter(
        (row) =>
          (status === row.status || status?.in?.includes(row.status)) &&
          (!id || id.in.includes(row.id)) &&
          inRange(row.invoice_date, OR?.[1]?.invoice_date),
      ),
    vehiclePurchase: ({ received_at, payable_cancelled_at }) =>
      (data.vehiclePurchase ?? []).filter((row) =>
        received_at
          ? inRange(row.received_at, received_at) && !row.payable_cancelled_at
          : inRange(row.payable_cancelled_at, payable_cancelled_at) &&
            row.export_booked_at,
      ),
    vehiclePurchasePayment: ({ paid_at, cancelled_at }) =>
      (data.offset ?? []).filter((row) =>
        paid_at
          ? inRange(row.paid_at, paid_at) && !row.cancelled_at
          : inRange(row.cancelled_at, cancelled_at) && row.export_booked_at,
      ),
  };
  const reads: string[] = [];
  const prisma = new Proxy(
    {},
    {
      get: (_target, model: string) => ({
        findMany: async (args: { where?: unknown; select?: any }) => {
          if (args.select?.file_bytes) reads.push(model);
          return tables[model]?.(args.where ?? {}) ?? [];
        },
      }),
    },
  );

  const next = async ([from, to]: readonly [string, string]) =>
    (
      await loadAccountingExportCandidates(
        prisma as never,
        'tenant-1',
        'le-1',
        new Date(from),
        new Date(to),
        allocationRulesForProfile(profile.code, profile.params),
      )
    ).filter((candidate) => !candidate.alreadyExported);

  /** Account, contra account, tax key and side of every row the next file holds. */
  const file = (candidates: Awaited<ReturnType<typeof next>>, to: string) => {
    const snapshot: AccountingExportProfileSnapshot = {
      version: 1,
      profileCode: profile.code,
      formatVersion: FORMAT_VERSION[profile.code],
      chart: 'SKR03',
      accountLength: 4,
      advisorNumber: '1',
      clientNumber: '1',
      fiscalYearStartMonth: 1,
      defaultDebtorAccount: null,
      serializerParams: profile.params,
      isEnabled: true,
    };
    const { bytes } = resolveAccountingExportSerializer(profile.code).serialize(
      {
        profile: snapshot,
        dateFrom: `${to.slice(0, 7)}-01`,
        dateTo: to,
        createdAt: new Date(to),
        rows: groupBookingRows(
          candidates.flatMap(({ rows }) => rows),
          profile.params,
        ),
      },
    );
    return { snapshot, bytes };
  };
  const shown = (bytes: Uint8Array) =>
    readWrittenRows(exportFileFormat(profile.code), bytes).map((row) =>
      `${row.side} ${row.gross} ${row.account} ${row.counterAccount} ${row.taxKey}`.trim(),
    );

  return {
    profile,
    runs,
    reads,
    next,
    async deliver(period: readonly [string, string]) {
      const candidates = await next(period);
      expect(candidates.flatMap(({ blockers }) => blockers)).toEqual([]);
      const { snapshot, bytes } = file(candidates, period[1]);
      const day = new Date(period[1]);
      for (const { id } of candidates) {
        const row = [
          ...(data.vehiclePurchase ?? []),
          ...(data.offset ?? []),
        ].find((entry) => entry.id === id.replace(':reversal', ''));
        if (row) {
          row[
            id.endsWith(':reversal') ? 'export_reversed_at' : 'export_booked_at'
          ] = day;
        }
      }
      runs.push({
        document_manifest: candidates.map(({ id, kind }) => ({ id, kind })),
        profile_snapshot: snapshot,
        file_bytes: bytes,
        withdrawn_at: null,
      });
      return shown(bytes);
    },
  };
}

const money = (value: number | string) => new Prisma.Decimal(value);

type BillOptions = {
  id?: string;
  number?: string;
  vendor: { id: string; name: string; account_number: string | null };
  lines?: { net: number; rate: number; cost?: string; code?: string }[];
};

function bill({
  id = 'bill-1',
  number = 'R-77',
  vendor,
  lines = [{ net: 100, rate: 19 }],
}: BillOptions): Record<string, any> {
  const rows = lines.map(({ net, rate, cost, code }, index) => ({
    id: `${id}-${index}`,
    quantity: money(1),
    unit_price: money(net),
    tax_rate: money(rate),
    tax_code: code ?? 'DOMESTIC',
    export_tax_rate: code ? money(19) : null,
    line_total: money(net)
      .mul(100 + rate)
      .div(100),
    cost_type: cost ?? null,
    purchase_order_item: null,
  }));
  return {
    id,
    vendor_invoice_number: number,
    invoice_date: new Date('2027-03-10'),
    posting_date: null,
    status: 'POSTED',
    total_amount: rows.reduce((sum, row) => sum.add(row.line_total), money(0)),
    legal_entity_id: 'le-1',
    vendor,
    lines: rows,
    reversals: [],
    reverses_invoice: null,
  };
}

function counterEntry(original: Record<string, any>): Record<string, any> {
  return {
    ...original,
    id: 'counter-1',
    vendor_invoice_number: `STORNO-${original.vendor_invoice_number}`,
    invoice_date: new Date('2027-04-05'),
    total_amount: original.total_amount.neg(),
    lines: original.lines.map((line: Record<string, any>) => ({
      ...line,
      id: `counter-${line.id}`,
      quantity: line.quantity.neg(),
      line_total: line.line_total.neg(),
    })),
    reverses_invoice: original,
  };
}

const vendorOf = (account: string | null, id = 'vendor-1') => ({
  id,
  name: id,
  account_number: account,
});

const BILL_PARAMS = {
  purchaseExpenseAccount: '3200',
  datev: { purchaseTaxKeys: { intraCommunity19: '19' } },
};
const AT_CODES = { vat20: '20', vat13: '13', vat10: '10' };

describe('counter booking of a delivered supplier bill (AUT-4888)', () => {
  it.each<[string, BillOptions['lines'], (b: any, v: any) => void]>([
    [
      'the expense account',
      [{ net: 100, rate: 19 }],
      (b) =>
        (b.profile.params = { ...BILL_PARAMS, purchaseExpenseAccount: '3400' }),
    ],
    [
      'the supplier account',
      [{ net: 100, rate: 19 }],
      (_b, v) => (v.account_number = '70011'),
    ],
    [
      'the supplier account, now without one',
      [{ net: 100, rate: 19 }],
      (_b, v) => (v.account_number = null),
    ],
    [
      'the tax key',
      [{ net: 100, rate: 0, code: 'INTRA_COMMUNITY' }],
      (b) =>
        (b.profile.params = {
          ...BILL_PARAMS,
          datev: { purchaseTaxKeys: { intraCommunity19: '91' } },
        }),
    ],
    [
      'the account of one cost type, which splits the lines anew',
      [
        { net: 100, rate: 19 },
        { net: 50, rate: 19, cost: 'RENT' },
      ],
      (b) =>
        (b.profile.params = {
          ...BILL_PARAMS,
          purchaseCostTypeAccounts: { RENT: '4210' },
        }),
    ],
    ['nothing', [{ net: 100, rate: 19 }], () => undefined],
  ])('mirrors the file after a change of %s', async (_name, lines, change) => {
    const vendor = vendorOf('70001');
    const cancelled = bill({ vendor, lines });
    const entity = books(DATEV, BILL_PARAMS, { purchaseInvoice: [cancelled] });
    const delivered = await entity.deliver(MARCH);

    change(entity, vendor);
    cancelled.status = 'CANCELLED';

    expect(delivered.length).toBeGreaterThan(0);
    expect(delivered.every((row) => row.startsWith('H'))).toBe(true);
    expect(await entity.deliver(MARCH)).toEqual(
      delivered.map((row) => row.replace('H', 'S')),
    );
    expect(await entity.next(MARCH)).toEqual([]);
  });

  it('mirrors the file with a counter-entry of a later month', async () => {
    const vendor = vendorOf('70001');
    const original = bill({ vendor });
    const data = { purchaseInvoice: [original] };
    const entity = books(DATEV, BILL_PARAMS, data);
    expect(await entity.deliver(MARCH)).toEqual(['H 119.00 70001 3200 9']);

    vendor.account_number = '70011';
    entity.profile.params = { purchaseExpenseAccount: '3400' };
    data.purchaseInvoice.push(counterEntry(original));
    const [counter] = await entity.next(APRIL);

    expect(counter).toMatchObject({
      id: 'counter-1',
      blockers: [],
      rows: [
        {
          documentId: 'counter-1',
          documentNumber: 'STORNO-R-77',
          documentDate: '2027-04-05',
          lineId: 'counter-bill-1-0',
          bookingText: 'ER STORNO-R-77',
        },
      ],
    });
    expect(await entity.deliver(APRIL)).toEqual(['S 119.00 70001 3200 9']);
  });

  it('uses the settings of today for a counter-entry of a bill that is in no file', async () => {
    const vendor = vendorOf('70001');
    const original = bill({ vendor });
    const data = { purchaseInvoice: [original] };
    const entity = books(DATEV, BILL_PARAMS, data);
    await entity.deliver(MARCH);
    entity.runs[0].withdrawn_at = new Date();
    vendor.account_number = '70011';
    data.purchaseInvoice.push(counterEntry(original));

    expect(await entity.deliver(APRIL)).toEqual(['S 119.00 70011 3200 9']);
  });

  it('takes the rows from the file when the lines add up differently today', async () => {
    const vendor = vendorOf('70001');
    const cancelled = bill({
      vendor,
      lines: [
        { net: 100, rate: 19 },
        { net: 50, rate: 19, cost: 'RENT' },
      ],
    });
    const entity = books(
      DATEV,
      { ...BILL_PARAMS, purchaseCostTypeAccounts: { RENT: '4210' } },
      { purchaseInvoice: [cancelled] },
    );
    await entity.deliver(MARCH);
    cancelled.lines[1].cost_type = null;
    cancelled.status = 'CANCELLED';

    const [counter] = await entity.next(MARCH);

    expect(
      counter.rows.map((row) => [
        row.polarity,
        row.net,
        row.tax,
        row.revenueAccount,
      ]),
    ).toEqual([
      ['S', '100.00', '19.00', '3200'],
      ['S', '50.00', '9.50', '4210'],
    ]);
  });

  it('tells two suppliers with the same bill number apart', async () => {
    const [changed, other] = [vendorOf('70001'), vendorOf('70002', 'vendor-2')];
    const cancelled = bill({ vendor: changed });
    const entity = books(DATEV, BILL_PARAMS, {
      purchaseInvoice: [
        bill({ id: 'bill-2', vendor: other, lines: [{ net: 200, rate: 19 }] }),
        cancelled,
      ],
    });
    await entity.deliver(MARCH);
    changed.account_number = '70011';
    cancelled.status = 'CANCELLED';

    expect(await entity.deliver(MARCH)).toEqual(['S 119.00 70001 3200 9']);
  });

  it('names the counter booking when two bills in the file fit', async () => {
    const [changed, other] = [vendorOf('70001'), vendorOf('70002', 'vendor-2')];
    const cancelled = bill({ vendor: changed });
    const entity = books(DATEV, BILL_PARAMS, {
      purchaseInvoice: [bill({ id: 'bill-2', vendor: other }), cancelled],
    });
    await entity.deliver(MARCH);
    changed.account_number = '70011';
    cancelled.status = 'CANCELLED';

    const [counter] = await entity.next(MARCH);

    expect(counter.onCurrentSettings).toBe(true);
    expect(counter.rows[0].debtorAccount).toBe('70011');
  });

  it('finds the rows of a file whose booking text was built differently', async () => {
    const vendor = vendorOf('70001');
    const cancelled = bill({ vendor });
    const entity = books(DATEV, BILL_PARAMS, { purchaseInvoice: [cancelled] });
    await entity.deliver(MARCH);
    const [run] = entity.runs;
    run.file_bytes = Buffer.from(
      run.file_bytes.toString('latin1').replace('ER R-77', 'Bill R-77'),
      'latin1',
    );
    vendor.account_number = '70011';
    cancelled.status = 'CANCELLED';

    expect(await entity.deliver(MARCH)).toEqual(['S 119.00 70001 3200 9']);
  });

  it('mirrors accounts and Steuercode of an RZL file, also with several lines', async () => {
    const vendor = vendorOf('70001');
    const params = {
      purchaseExpenseAccount: '5200',
      rzl: { steuercodes: AT_CODES },
    };
    const cancelled = bill({
      vendor,
      number: 'LONG-NUMBER-2027-0001',
      lines: [
        { net: 100, rate: 20 },
        { net: 50, rate: 10 },
      ],
    });
    const entity = books(RZL, params, { purchaseInvoice: [cancelled] });
    const delivered = await entity.deliver(MARCH);
    expect(delivered).toEqual([
      'H 55.00 70001 5200 10',
      'H 120.00 70001 5200 20',
    ]);

    vendor.account_number = '70011';
    entity.profile.params = {
      purchaseExpenseAccount: '5400',
      rzl: { steuercodes: { ...AT_CODES, vat20: '22' } },
    };
    cancelled.status = 'CANCELLED';

    expect(await entity.deliver(MARCH)).toEqual(
      delivered.map((row) => row.replace('H', 'S')),
    );
  });

  it('finds a number with U+FFFD in an RZL file written before AUT-4949', async () => {
    const vendor = vendorOf('70001');
    const cancelled = bill({
      vendor,
      number: 'R\uFFFD77',
      lines: [{ net: 100, rate: 20 }],
    });
    const entity = books(
      RZL,
      { purchaseExpenseAccount: '5200', rzl: { steuercodes: AT_CODES } },
      { purchaseInvoice: [cancelled] },
    );
    await entity.deliver(MARCH);
    const [run] = entity.runs;
    // Such a file holds the character as byte 0x9D.
    run.file_bytes = Buffer.from(
      run.file_bytes.toString('latin1').replaceAll('R-77', 'R\x9D77'),
      'latin1',
    );
    expect(run.file_bytes.includes(0x9d)).toBe(true);
    vendor.account_number = '70011';
    cancelled.status = 'CANCELLED';

    expect(await entity.deliver(MARCH)).toEqual(['S 120.00 70001 5200 20']);
  });

  it('keeps the settings of today when the file has another format', async () => {
    const cancelled = bill({
      vendor: vendorOf('70001'),
      lines: [{ net: 100, rate: 0 }],
    });
    const entity = books(DATEV, BILL_PARAMS, { purchaseInvoice: [cancelled] });
    await entity.deliver(MARCH);
    entity.profile.code = RZL;
    entity.profile.params = {
      purchaseExpenseAccount: '5400',
      rzl: { steuercodes: { ...AT_CODES, vat0: '0' } },
    };
    cancelled.status = 'CANCELLED';

    expect((await entity.next(MARCH))[0].onCurrentSettings).toBe(true);
  });

  it('reads no file when nothing is open', async () => {
    const cancelled = bill({ vendor: vendorOf('70001') });
    const entity = books(DATEV, BILL_PARAMS, { purchaseInvoice: [cancelled] });
    await entity.deliver(MARCH);
    await entity.next(MARCH);
    expect(entity.reads).toEqual([]);
    cancelled.status = 'CANCELLED';
    await entity.deliver(MARCH);
    expect(entity.reads).toHaveLength(1);
    await entity.next(MARCH);
    expect(entity.reads).toHaveLength(1);
  });
});

describe('counter booking of a delivered car purchase and offset (AUT-4888)', () => {
  const CAR_PARAMS = {
    vehiclePurchaseStockAccount: '7200',
    vehiclePurchaseSellerAccount: '70000',
    marginScheme: { enabled: false, tradeInAccount: '1592' },
  };
  const CHANGED = {
    vehiclePurchaseStockAccount: '7210',
    vehiclePurchaseSellerAccount: '70010',
    marginScheme: { enabled: false, tradeInAccount: '1595' },
  };

  const car = (facts: Record<string, unknown> = {}): Record<string, any> => ({
    id: 'vp-1',
    purchase_number: 'VP-1',
    acquisition_kind: 'DIRECT',
    purchase_price: money(2000),
    tax_basis: null,
    received_at: new Date('2027-03-11T10:00:00Z'),
    payable_cancelled_at: null,
    export_booked_at: null,
    export_reversed_at: null,
    site_id: 'site-1',
    vendor_id: null,
    seller_invoice_number: null,
    trade_in_revaluations: [],
    vendor: null,
    customer: { company_name: null, first_name: 'Max', last_name: 'Muster' },
    loan: null,
    trade_in_sales: [],
    ...facts,
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['a private seller', {}, 'S 2000.00 7200 70000'],
    [
      'a company with VAT shown',
      { tax_basis: 'VAT_SHOWN', vendor: vendorOf('70001') },
      'H 2000.00 70001 7200 9',
    ],
    ['a trade-in', { acquisition_kind: 'TRADE_IN' }, 'S 2000.00 7200 1592'],
  ])('mirrors the purchase from %s', async (_name, facts, row) => {
    const purchase = car(facts);
    const entity = books(DATEV, CAR_PARAMS, { vehiclePurchase: [purchase] });
    expect(await entity.deliver(MARCH)).toEqual([row]);

    entity.profile.params = CHANGED;
    if (purchase.vendor) purchase.vendor.account_number = null;
    purchase.payable_cancelled_at = new Date('2027-04-05T10:00:00Z');

    const side = row.startsWith('S') ? 'H' : 'S';
    expect(await entity.deliver(APRIL)).toEqual([`${side}${row.slice(1)}`]);
    expect(await entity.next(APRIL)).toEqual([]);
  });

  it('mirrors a trade-in that the settings of today would leave to the sale invoice', async () => {
    const purchase = car({ acquisition_kind: 'TRADE_IN' });
    const entity = books(DATEV, CAR_PARAMS, { vehiclePurchase: [purchase] });
    await entity.deliver(MARCH);
    entity.profile.params = {
      ...CAR_PARAMS,
      vehiclePurchaseStockAccount: '1592',
    };
    purchase.payable_cancelled_at = new Date('2027-04-05T10:00:00Z');

    expect(await entity.deliver(APRIL)).toEqual(['H 2000.00 7200 1592']);
  });

  it('takes a value agreed anew back from the delivered accounts', async () => {
    const purchase = car({ acquisition_kind: 'TRADE_IN' });
    const entity = books(DATEV, CAR_PARAMS, { vehiclePurchase: [purchase] });
    await entity.deliver(MARCH);
    entity.profile.params = CHANGED;
    purchase.purchase_price = money(1800);
    purchase.payable_cancelled_at = new Date('2027-04-05T10:00:00Z');

    expect(await entity.deliver(APRIL)).toEqual(['H 1800.00 7200 1592']);
  });

  const offsetOn = (
    id: string,
    debtorAccount: string,
  ): Record<string, any> => ({
    id,
    amount: money(500),
    paid_at: new Date('2027-03-12'),
    cancelled_at: null,
    export_booked_at: null,
    export_reversed_at: null,
    vehicle_purchase: car(),
    invoice_payment: {
      invoice: {
        invoice_number: 'RE-1',
        items: [
          {
            accounting_snapshot: {
              revenueAccount: '8400',
              debtorAccount,
              taxMode: 'STANDARD',
              taxRate: '19.00',
              countryIso: 'DE',
            },
          },
        ],
      },
    },
  });

  it('mirrors an offset against a customer invoice', async () => {
    const offset = offsetOn('off-1', '10000');
    const entity = books(DATEV, CAR_PARAMS, { offset: [offset] });
    expect(await entity.deliver(MARCH)).toEqual(['S 500.00 70000 10000']);

    entity.profile.params = CHANGED;
    offset.cancelled_at = new Date('2027-04-05T10:00:00Z');

    expect(await entity.deliver(APRIL)).toEqual(['H 500.00 70000 10000']);
  });

  it('keeps the customer account of the one of two offsets that is cancelled', async () => {
    const offset = offsetOn('off-2', '10001');
    const entity = books(DATEV, CAR_PARAMS, {
      offset: [offsetOn('off-1', '10000'), offset],
    });
    await entity.deliver(MARCH);

    entity.profile.params = CHANGED;
    offset.cancelled_at = new Date('2027-04-05T10:00:00Z');

    expect(await entity.deliver(APRIL)).toEqual(['H 500.00 70000 10001']);
  });
});

describe('reversal of a delivered customer document (AUT-4888)', () => {
  const allocation = (
    countryIso: string,
    taxMode: string,
    taxRate: string,
  ) => ({
    profileVersion: 1,
    sourceCategoryKey: 'manual_line',
    sourceCategoryLabel: 'Manual',
    revenueAccount: '8400',
    debtorAccount: '10000',
    taxMode,
    taxRate,
    taxTreatment: 'automatic',
    buKey: null,
    countryIso,
    currency: 'EUR',
  });

  /** One line of 100.00 net, rounded up by 0.02 to the payable amount. */
  function snapshot(kind: 'INVOICE' | 'CREDIT_NOTE', country: string) {
    const rate = country === 'DE' ? 19 : 20;
    const gross = `${100 + rate}.00`;
    return {
      schema_version: 2,
      document_kind: kind,
      site_id: 'site-1',
      legal_entity_id: 'le-1',
      date: '2027-03-15',
      currency: 'EUR',
      tax_mode: 'STANDARD',
      items: [
        {
          id: 'line-1',
          net: '100.00',
          tax: `${rate}.00`,
          gross,
          accounting_allocation: allocation(country, 'STANDARD', `${rate}.00`),
        },
      ],
      tax_breakdown: [
        { rate: `${rate}.00`, net: '100.00', tax: `${rate}.00`, gross },
      ],
      rounding_amount: '0.02',
      total_net: '100.00',
      total_tax: `${rate}.00`,
      total_gross: `${100 + rate}.02`,
      original_document: { id: 'inv-1', number: 'RE-1', date: '2027-03-01' },
      customer: { first_name: 'Max', last_name: 'Muster' },
      seller: { name: 'Garage GmbH' },
      snapshot_created_at: '2027-03-15T10:00:00.000Z',
      vehicle: null,
      notes: null,
    };
  }

  const creditNote = (facts: unknown): Record<string, any> => ({
    id: 'cn-1',
    credit_number: 'GS-1',
    status: 'FINALIZED',
    site_id: 'site-1',
    date: new Date('2027-03-15'),
    total_gross: money('119.02'),
    original_invoice_id: 'inv-1',
    original_invoice: { snapshot: {}, down_payment: null },
    snapshot: facts,
    reversal_number: 'ST-1',
    reversal_date: null,
    reversal_snapshot: {},
    items: [],
  });

  it.each<[string, Params, Params, string[]]>([
    [
      DATEV,
      { roundingAccount: '4905' },
      { roundingAccount: '4906' },
      ['119.00 10000 8400', '0.02 10000 4905'],
    ],
    [
      RZL,
      {
        roundingAccount: '4905',
        roundingSteuercode: '0',
        rzl: { steuercodes: AT_CODES },
      },
      {
        roundingAccount: '4906',
        roundingSteuercode: '0',
        rzl: { steuercodes: { ...AT_CODES, vat20: '22' } },
      },
      ['120.00 10000 8400 20', '0.02 10000 4905 0'],
    ],
    [
      BMD,
      {
        roundingAccount: '4905',
        roundingSteuercode: '0',
        bmd: { steuercodes: AT_CODES },
      },
      {
        roundingAccount: '4906',
        roundingSteuercode: '9',
        bmd: { steuercodes: { ...AT_CODES, vat20: '22' } },
      },
      ['120.00 10000 8400 20', '0.02 10000 4905 0'],
    ],
  ])(
    'mirrors the rounding row of a credit note in the file of %s',
    async (profile, params, changed, rows) => {
      const country = profile === DATEV ? 'DE' : 'AT';
      const note = creditNote(snapshot('CREDIT_NOTE', country));
      const entity = books(profile, params, { creditNote: [note] });
      expect(await entity.deliver(MARCH)).toEqual(rows.map((r) => `H ${r}`));

      entity.profile.params = changed;
      note.status = 'REVERSED';
      note.reversal_date = new Date('2027-04-05');

      expect(await entity.deliver(APRIL)).toEqual(rows.map((r) => `S ${r}`));
    },
  );

  it('mirrors the margin VAT row of a credit note', async () => {
    const line = {
      id: 'car',
      net: '5000.00',
      tax: '0.00',
      gross: '5000.00',
      accounting_allocation: allocation('DE', 'MARGIN_SCHEME', '0.00'),
    };
    const note = creditNote({
      ...snapshot('CREDIT_NOTE', 'DE'),
      tax_mode: 'MARGIN_SCHEME',
      margin: { margin_tax: '100.00' },
      items: [line],
      tax_breakdown: [],
      rounding_amount: null,
      total_gross: '5000.00',
    });
    const margin = (vatAccount: string) => ({
      marginScheme: { enabled: true, vatAccount },
    });
    const entity = books(DATEV, margin('1776'), { creditNote: [note] });
    expect(await entity.deliver(MARCH)).toEqual([
      'H 4900.00 10000 8400',
      'H 100.00 10000 1776',
    ]);

    entity.profile.params = margin('1777');
    note.status = 'REVERSED';
    note.reversal_date = new Date('2027-04-05');

    expect(await entity.deliver(APRIL)).toEqual([
      'S 4900.00 10000 8400',
      'S 100.00 10000 1776',
    ]);
  });

  it('mirrors a cancelled invoice after the rounding account was removed', async () => {
    const facts = snapshot('INVOICE', 'DE');
    const invoice: Record<string, any> = {
      id: 'inv-9',
      invoice_number: 'RE-9',
      status: 'ISSUED',
      tax_mode: 'STANDARD',
      site_id: 'site-1',
      legal_entity_id: 'le-1',
      date: new Date('2027-03-15'),
      snapshot: facts,
      items: [
        {
          id: 'line-1',
          position: 1,
          accounting_snapshot: facts.items[0].accounting_allocation,
        },
      ],
    };
    const entity = books(
      DATEV,
      { roundingAccount: '4905' },
      { invoice: [invoice] },
    );
    expect(await entity.deliver(MARCH)).toEqual([
      'S 119.00 10000 8400',
      'S 0.02 10000 4905',
    ]);

    entity.profile.params = {};
    invoice.status = 'CANCELLED';
    const counter = (await entity.next(MARCH)).find(({ id }) =>
      id.endsWith(':reversal'),
    );

    expect(counter?.blockers).toEqual([]);
    expect(counter?.rows.map((row) => row.revenueAccount)).toEqual([
      '8400',
      '4905',
    ]);
  });
});
