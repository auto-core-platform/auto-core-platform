import { describe, expect, it } from 'vitest';
import {
  CostBearer,
  DiscountType,
  InvoiceTaxMode,
  Prisma,
} from '@prisma/client';
import {
  collectiveLine,
  prepareCollective,
  returnedPennyLine,
} from '../invoices/collective/collective-invoice.spec.support.js';
import {
  aggregateRevenueReport,
  classifyRevenueSource,
  type RevenueCreditNoteRow,
  type RevenueInvoiceRow,
} from './finance-revenue-report.aggregate.js';

const d = (value: string) => new Prisma.Decimal(value);

const marginSnapshot = (marginTax: string) => ({
  margin: { margin_tax: marginTax, cost_basis: '0.00', tax_rate: '20.00' },
});

function workshopInvoice(
  overrides: Partial<RevenueInvoiceRow> & { id: string },
): RevenueInvoiceRow {
  return {
    tax_mode: InvoiceTaxMode.STANDARD,
    workshop_order_id: 'wo-1',
    vehicle_sale_id: null,
    global_discount_type: null,
    global_discount_value: null,
    total_net: d('0'),
    total_tax: d('0'),
    total_gross: d('0'),
    items: [],
    ...overrides,
  };
}

const GROUP_NAMES = new Map([
  [1, 'Labor'],
  [2, 'Parts'],
  [3, 'Vehicle used (margin)'],
]);

describe('finance-revenue-report.aggregate', () => {
  it('AUT-640: counts revenue per cost bearer, credit notes reduce their own bearer', () => {
    const line = (id: string, price: string) => ({
      id,
      revenue_group_id: 1,
      quantity: d('1'),
      unit_price: d(price),
      line_total: d(price),
      line_discount_type: null,
      line_discount_value: null,
      tax_rate: d('20'),
    });
    const report = aggregateRevenueReport({
      groupNames: GROUP_NAMES,
      period: {
        from: '2026-01-01',
        to: '2026-01-31',
        timezone: 'Europe/Vienna',
      },
      site_id: null,
      invoices: [
        workshopInvoice({
          id: 'inv-customer',
          cost_bearer: CostBearer.CUSTOMER,
          items: [line('l1', '100.00')],
        }),
        workshopInvoice({
          id: 'inv-warranty',
          cost_bearer: CostBearer.WARRANTY,
          items: [line('l2', '60.00')],
        }),
        workshopInvoice({ id: 'inv-legacy', items: [line('l3', '10.00')] }),
      ],
      creditNotes: [
        {
          id: 'cn-1',
          total_net: d('60.00'),
          total_tax: d('12.00'),
          total_gross: d('72.00'),
          snapshot: null,
          original_invoice: {
            workshop_order_id: 'wo-1',
            vehicle_sale_id: null,
            cost_bearer: CostBearer.WARRANTY,
            tax_mode: InvoiceTaxMode.STANDARD,
            total_tax: d('12.00'),
          },
          items: [
            {
              snapshot: { net: '60.00', tax: '12.00', gross: '72.00' },
              original_invoice_item: { revenue_group_id: 1 },
            },
          ],
        },
      ],
    });
    expect(
      report.by_cost_bearer.map((row) => [row.cost_bearer, row.net.toFixed(2)]),
    ).toEqual([
      [CostBearer.CUSTOMER, '110.00'],
      [CostBearer.WARRANTY, '0.00'],
    ]);
    // The bearers add up to the report total.
    expect(
      report.by_cost_bearer
        .reduce((sum, row) => sum.add(row.net), d('0'))
        .toFixed(2),
    ).toBe(report.totals.net.toFixed(2));
  });

  it('classifies workshop, vehicle sales, and other sources', () => {
    expect(
      classifyRevenueSource({
        workshop_order_id: 'wo',
        vehicle_sale_id: null,
      }),
    ).toBe('workshop');
    expect(
      classifyRevenueSource({
        workshop_order_id: null,
        vehicle_sale_id: 'vs',
      }),
    ).toBe('vehicle_sales');
    expect(
      classifyRevenueSource({
        workshop_order_id: null,
        vehicle_sale_id: null,
      }),
    ).toBe('other');
  });

  it('aggregates standard lines and subtracts credit notes by group', () => {
    const invoices: RevenueInvoiceRow[] = [
      workshopInvoice({
        id: 'inv-1',
        items: [
          {
            id: 'line-1',
            revenue_group_id: 2,
            quantity: d('1'),
            unit_price: d('100.00'),
            line_total: d('100.00'),
            line_discount_type: null,
            line_discount_value: null,
            tax_rate: d('20'),
          },
        ],
      }),
    ];
    const creditNotes: RevenueCreditNoteRow[] = [
      {
        id: 'cn-1',
        total_net: d('50.00'),
        total_tax: d('10.00'),
        total_gross: d('60.00'),
        snapshot: null,
        original_invoice: {
          workshop_order_id: 'wo-1',
          vehicle_sale_id: null,
          tax_mode: InvoiceTaxMode.STANDARD,
          total_tax: d('10.00'),
        },
        items: [
          {
            snapshot: { net: '50.00', tax: '10.00', gross: '60.00' },
            original_invoice_item: { revenue_group_id: 2 },
          },
        ],
      },
    ];

    const report = aggregateRevenueReport({
      groupNames: GROUP_NAMES,
      period: {
        from: '2026-01-01',
        to: '2026-01-31',
        timezone: 'Europe/Vienna',
      },
      site_id: 'site-1',
      invoices,
      creditNotes,
    });

    expect(report.totals.net.toFixed(2)).toBe('50.00');
    expect(report.totals.vat.toFixed(2)).toBe('10.00');
    expect(report.totals.gross.toFixed(2)).toBe('60.00');
    expect(report.by_source[0]).toMatchObject({
      source: 'workshop',
      net: d('50.00'),
    });
    expect(report.by_revenue_group).toEqual([
      {
        revenue_group_id: 2,
        name: 'Parts',
        net: d('50.00'),
        vat: d('10.00'),
        gross: d('60.00'),
      },
    ]);
    expect(report.invoice_count).toBe(1);
  });

  it('uses document net for margin-scheme invoices, not line gross', () => {
    const invoices: RevenueInvoiceRow[] = [
      {
        id: 'margin-1',
        tax_mode: InvoiceTaxMode.MARGIN_SCHEME,
        workshop_order_id: null,
        vehicle_sale_id: 'sale-1',
        global_discount_type: null,
        global_discount_value: null,
        total_net: d('2500.00'),
        total_tax: d('500.00'),
        total_gross: d('3000.00'),
        items: [
          {
            id: 'line-1',
            revenue_group_id: 3,
            quantity: d('1'),
            unit_price: d('3000.00'),
            line_total: d('3000.00'),
            line_discount_type: null,
            line_discount_value: null,
            tax_rate: d('20'),
          },
        ],
      },
    ];

    const report = aggregateRevenueReport({
      groupNames: GROUP_NAMES,
      period: {
        from: '2026-02-01',
        to: '2026-02-28',
        timezone: 'Europe/Vienna',
      },
      site_id: 'site-1',
      invoices,
      creditNotes: [],
    });

    expect(
      report.by_source.find((row) => row.source === 'vehicle_sales')?.net,
    ).toEqual(d('2500.00'));
    expect(report.by_revenue_group[0]).toMatchObject({
      name: 'Vehicle used (margin)',
      net: d('2500.00'),
      vat: d('500.00'),
      gross: d('3000.00'),
    });
  });

  it('nets a full credit to zero when line discounts match the credit snapshot', () => {
    const invoices: RevenueInvoiceRow[] = [
      workshopInvoice({
        id: 'inv-disc',
        items: [
          {
            id: 'line-1',
            revenue_group_id: 1,
            quantity: d('2'),
            unit_price: d('25.00'),
            line_total: d('50.00'),
            line_discount_type: DiscountType.PERCENTAGE,
            line_discount_value: d('10'),
            tax_rate: d('20'),
          },
        ],
      }),
    ];
    const creditNotes: RevenueCreditNoteRow[] = [
      {
        id: 'cn-full',
        total_net: d('45.00'),
        total_tax: d('9.00'),
        total_gross: d('54.00'),
        snapshot: null,
        original_invoice: {
          workshop_order_id: 'wo-1',
          vehicle_sale_id: null,
          tax_mode: InvoiceTaxMode.STANDARD,
          total_tax: d('9.00'),
        },
        items: [
          {
            snapshot: { net: '45.00', tax: '9.00', gross: '54.00' },
            original_invoice_item: { revenue_group_id: 1 },
          },
        ],
      },
    ];

    const report = aggregateRevenueReport({
      groupNames: GROUP_NAMES,
      period: {
        from: '2026-03-01',
        to: '2026-03-31',
        timezone: 'Europe/Vienna',
      },
      site_id: 'site-1',
      invoices,
      creditNotes,
    });

    expect(report.totals.net.toFixed(2)).toBe('0.00');
    expect(report.totals.vat.toFixed(2)).toBe('0.00');
    expect(report.totals.gross.toFixed(2)).toBe('0.00');
    expect(report.by_source[0].net.toFixed(2)).toBe('0.00');
    expect(report.by_revenue_group[0].net.toFixed(2)).toBe('0.00');
  });

  it('counts the full sale price on an invoice that billed only the amount due', () => {
    const invoices: RevenueInvoiceRow[] = [
      {
        id: 'margin-trade',
        tax_mode: InvoiceTaxMode.MARGIN_SCHEME,
        workshop_order_id: null,
        vehicle_sale_id: 'sale-2',
        global_discount_type: null,
        global_discount_value: null,
        total_net: d('14500.00'),
        total_tax: d('500.00'),
        total_gross: d('11000.00'),
        items: [
          {
            id: 'line-sale',
            revenue_group_id: 3,
            quantity: d('1'),
            unit_price: d('15000.00'),
            line_total: d('15000.00'),
            line_discount_type: null,
            line_discount_value: null,
            tax_rate: d('20'),
          },
          {
            id: 'line-trade',
            revenue_group_id: 3,
            quantity: d('1'),
            unit_price: d('-4000.00'),
            line_total: d('-4000.00'),
            line_discount_type: null,
            line_discount_value: null,
            tax_rate: d('20'),
          },
        ],
      },
    ];

    const report = aggregateRevenueReport({
      groupNames: GROUP_NAMES,
      period: {
        from: '2026-04-01',
        to: '2026-04-30',
        timezone: 'Europe/Vienna',
      },
      site_id: 'site-1',
      invoices,
      creditNotes: [],
    });

    expect(report.totals.gross.toFixed(2)).toBe('15000.00');
    expect(report.totals.vat.toFixed(2)).toBe('500.00');
    expect(report.totals.net.toFixed(2)).toBe('14500.00');
  });

  it('nets a full margin-scheme credit to zero using snapshot margin VAT', () => {
    const invoices: RevenueInvoiceRow[] = [
      {
        id: 'margin-inv',
        tax_mode: InvoiceTaxMode.MARGIN_SCHEME,
        workshop_order_id: null,
        vehicle_sale_id: 'sale-margin',
        global_discount_type: null,
        global_discount_value: null,
        total_net: d('14500.00'),
        total_tax: d('500.00'),
        total_gross: d('15000.00'),
        items: [
          {
            id: 'line-1',
            revenue_group_id: 3,
            quantity: d('1'),
            unit_price: d('15000.00'),
            line_total: d('15000.00'),
            line_discount_type: null,
            line_discount_value: null,
            tax_rate: d('20'),
          },
        ],
      },
    ];
    const creditNotes: RevenueCreditNoteRow[] = [
      {
        id: 'cn-margin-full',
        total_net: d('15000.00'),
        total_tax: d('0.00'),
        total_gross: d('15000.00'),
        snapshot: marginSnapshot('500.00'),
        original_invoice: {
          workshop_order_id: null,
          vehicle_sale_id: 'sale-margin',
          tax_mode: InvoiceTaxMode.MARGIN_SCHEME,
          total_tax: d('500.00'),
        },
        items: [
          {
            snapshot: { net: '15000.00', tax: '0.00', gross: '15000.00' },
            original_invoice_item: {
              revenue_group_id: 3,
            },
          },
        ],
      },
    ];

    const report = aggregateRevenueReport({
      groupNames: GROUP_NAMES,
      period: {
        from: '2026-05-01',
        to: '2026-05-31',
        timezone: 'Europe/Vienna',
      },
      site_id: 'site-1',
      invoices,
      creditNotes,
    });

    expect(report.totals.net.toFixed(2)).toBe('0.00');
    expect(report.totals.vat.toFixed(2)).toBe('0.00');
    expect(report.totals.gross.toFixed(2)).toBe('0.00');
    expect(
      report.by_source.find((row) => row.source === 'vehicle_sales'),
    ).toMatchObject({ net: d('0.00'), vat: d('0.00'), gross: d('0.00') });
  });

  it('nets a full margin credit with trade-in to zero on net, VAT, and gross', () => {
    const invoices: RevenueInvoiceRow[] = [
      {
        id: 'margin-trade',
        tax_mode: InvoiceTaxMode.MARGIN_SCHEME,
        workshop_order_id: null,
        vehicle_sale_id: 'sale-trade',
        global_discount_type: null,
        global_discount_value: null,
        total_net: d('14500.00'),
        total_tax: d('500.00'),
        total_gross: d('11000.00'),
        items: [
          {
            id: 'line-sale',
            revenue_group_id: 3,
            quantity: d('1'),
            unit_price: d('15000.00'),
            line_total: d('15000.00'),
            line_discount_type: null,
            line_discount_value: null,
            tax_rate: d('20'),
          },
          {
            id: 'line-trade',
            revenue_group_id: 3,
            quantity: d('1'),
            unit_price: d('-4000.00'),
            line_total: d('-4000.00'),
            line_discount_type: null,
            line_discount_value: null,
            tax_rate: d('20'),
          },
        ],
      },
    ];
    const creditNotes: RevenueCreditNoteRow[] = [
      {
        id: 'cn-margin-trade',
        total_net: d('11000.00'),
        total_tax: d('0.00'),
        total_gross: d('11000.00'),
        snapshot: marginSnapshot('500.00'),
        original_invoice: {
          workshop_order_id: null,
          vehicle_sale_id: 'sale-trade',
          tax_mode: InvoiceTaxMode.MARGIN_SCHEME,
          total_tax: d('500.00'),
        },
        items: [
          {
            snapshot: { net: '15000.00', tax: '0.00', gross: '15000.00' },
            original_invoice_item: {
              revenue_group_id: 3,
            },
          },
          {
            snapshot: { net: '-4000.00', tax: '0.00', gross: '-4000.00' },
            original_invoice_item: {
              revenue_group_id: 3,
            },
          },
        ],
      },
    ];

    const report = aggregateRevenueReport({
      groupNames: GROUP_NAMES,
      period: {
        from: '2026-06-01',
        to: '2026-06-30',
        timezone: 'Europe/Vienna',
      },
      site_id: 'site-1',
      invoices,
      creditNotes,
    });

    expect(report.totals.net.toFixed(2)).toBe('0.00');
    expect(report.totals.vat.toFixed(2)).toBe('0.00');
    expect(report.totals.gross.toFixed(2)).toBe('0.00');
  });
  describe('AUT-2595: grouping by revenue group id', () => {
    const period = {
      from: '2026-12-01',
      to: '2026-12-31',
      timezone: 'Europe/Vienna',
    };
    const line = (
      id: string,
      price: string,
      revenue_group_id: number | null,
    ) => ({
      id,
      revenue_group_id,
      quantity: d('1'),
      unit_price: d(price),
      line_total: d(price),
      line_discount_type: null,
      line_discount_value: null,
      tax_rate: d('20'),
    });
    const credit = (groupId: number | null, net: string) => ({
      id: 'cn-1',
      total_net: d(net),
      total_tax: d('0.00'),
      total_gross: d(net),
      snapshot: null,
      original_invoice: {
        workshop_order_id: 'wo-1',
        vehicle_sale_id: null,
        tax_mode: InvoiceTaxMode.STANDARD,
        total_tax: d('0.00'),
      },
      items: [
        {
          snapshot: { net, tax: '0.00', gross: net },
          original_invoice_item: { revenue_group_id: groupId },
        },
      ],
    });
    const run = (
      groupNames: ReadonlyMap<number, string>,
      creditNotes: RevenueCreditNoteRow[] = [],
    ) =>
      aggregateRevenueReport({
        period,
        site_id: 'site-1',
        groupNames,
        invoices: [
          workshopInvoice({
            id: 'inv-1',
            items: [line('a', '100.00', 1), line('b', '40.00', null)],
          }),
        ],
        creditNotes,
      });

    it('shows the current group name, so a renamed group keeps its history', () => {
      const before = run(new Map([[1, 'Services / Labor 20%']]));
      const after = run(new Map([[1, 'Arbeit 20%']]));
      expect(before.by_revenue_group.map((row) => row.name)).toContain(
        'Services / Labor 20%',
      );
      expect(
        after.by_revenue_group.find((row) => row.revenue_group_id === 1),
      ).toMatchObject({ name: 'Arbeit 20%', net: d('100.00') });
    });

    it('reports lines without a group as "Ohne Erlösgruppe"', () => {
      const report = run(new Map([[1, 'Arbeit 20%']]));
      expect(
        report.by_revenue_group.find((row) => row.revenue_group_id === null),
      ).toMatchObject({ name: 'Ohne Erlösgruppe', net: d('40.00') });
      expect(report.by_revenue_group.map((row) => row.name)).not.toContain(
        'Other',
      );
    });

    it('subtracts a credit note from the group of its original line', () => {
      const report = run(new Map([[1, 'Arbeit 20%']]), [credit(1, '30.00')]);
      expect(
        report.by_revenue_group.find((row) => row.revenue_group_id === 1)?.net,
      ).toEqual(d('70.00'));
      expect(report.totals.net).toEqual(d('110.00'));
    });
  });
});

describe('collective invoices (AUT-4537)', () => {
  it('reports the frozen net, and computes it for every other invoice', async () => {
    const { snapshot } = await prepareCollective({
      lines: [returnedPennyLine()],
    });
    const net = (invoiceSnapshot: unknown) =>
      aggregateRevenueReport({
        groupNames: GROUP_NAMES,
        period: {
          from: '2026-12-01',
          to: '2026-12-31',
          timezone: 'Europe/Vienna',
        },
        site_id: null,
        creditNotes: [],
        invoices: [
          workshopInvoice({
            id: 'collective',
            workshop_order_id: null,
            total_net: d('10.00'),
            total_tax: d('2.00'),
            total_gross: d('12.00'),
            snapshot: invoiceSnapshot,
            items: [
              {
                id: '1',
                revenue_group_id: 2,
                quantity: d('1'),
                unit_price: d('20.00'),
                line_total: d('20.00'),
                line_discount_type: DiscountType.PERCENTAGE,
                line_discount_value: d('10'),
                tax_rate: d('20'),
              },
            ],
          }),
        ],
      }).by_revenue_group.map((row) => row.net.toFixed(2));

    expect(net(snapshot)).toEqual(['0.05']);
    expect(net(null)).toEqual(['18.00']);
  });

  it('AUT-4541: goods credits lower revenue, and an invoice billed again after an error counts once', async () => {
    const collective = async (id: string, nets: Record<string, string>) => {
      const lines = Object.entries(nets).map(([itemId, net]) =>
        collectiveLine(itemId, '1', net),
      );
      const { snapshot } = await prepareCollective({ invoiceId: id, lines });
      return workshopInvoice({
        id,
        workshop_order_id: null,
        total_net: d(snapshot.total_net),
        total_tax: d(snapshot.total_tax),
        total_gross: d(snapshot.total_gross),
        snapshot,
        items: lines.map((line) => ({
          id: line.itemId,
          revenue_group_id: 2,
          quantity: line.quantity,
          unit_price: line.unitPrice,
          line_total: line.net,
          line_discount_type: null,
          line_discount_value: null,
          tax_rate: line.taxRate,
        })),
      });
    };
    const credit = (
      id: string,
      net: string,
      tax: string,
      gross: string,
    ): RevenueCreditNoteRow => ({
      id,
      total_net: d(net),
      total_tax: d(tax),
      total_gross: d(gross),
      snapshot: null,
      original_invoice: {
        workshop_order_id: null,
        vehicle_sale_id: null,
        tax_mode: InvoiceTaxMode.STANDARD,
        total_tax: d('62.80'),
      },
      items: [
        {
          snapshot: { net, tax, gross },
          original_invoice_item: { revenue_group_id: 2 },
        },
      ],
    });
    const totals = (
      invoices: RevenueInvoiceRow[],
      creditNotes: RevenueCreditNoteRow[],
    ) => {
      const { net, vat, gross } = aggregateRevenueReport({
        groupNames: GROUP_NAMES,
        period: {
          from: '2026-12-01',
          to: '2026-12-31',
          timezone: 'Europe/Vienna',
        },
        site_id: null,
        invoices,
        creditNotes,
      }).totals;
      return [net, vat, gross].map((amount) => amount.toFixed(2));
    };
    const wrong = await collective('wrong', { '1': '120.00', '2': '194.00' });
    const again = await collective('again', { '3': '194.00' });
    const goods = credit('goods', '120.00', '24.00', '144.00');
    const rest = credit('billing-error', '194.00', '38.80', '232.80');
    const remaining = ['194.00', '38.80', '232.80'];

    expect(totals([wrong], [])).toEqual(['314.00', '62.80', '376.80']);
    expect(totals([wrong], [goods])).toEqual(remaining);
    expect(totals([wrong], [goods, rest])).toEqual(['0.00', '0.00', '0.00']);
    expect(totals([wrong, again], [goods, rest])).toEqual(remaining);
  });
});
