import { describe, expect, it, jest } from '@jest/globals';
import { InvoiceTaxMode, Prisma } from '@prisma/client';
import { WeeklyReportDataService } from '../reports/weekly-report/weekly-report-data.service.js';
import {
  aggregateRevenueReport,
  type RevenueInvoiceRow,
} from './finance-revenue-report.aggregate.js';
import type { GetRevenueReportParams } from './finance.service.js';
import { RevenueStatementService } from './revenue-statement.service.js';

const d = (value: string) => new Prisma.Decimal(value);
const TIME_ZONE = 'Europe/Vienna';

function invoice(
  id: string,
  price: string,
  links: Partial<RevenueInvoiceRow> = {},
): RevenueInvoiceRow {
  return {
    id,
    tax_mode: InvoiceTaxMode.STANDARD,
    workshop_order_id: null,
    vehicle_sale_id: null,
    global_discount_type: null,
    global_discount_value: null,
    total_net: d(price),
    total_tax: d('0'),
    total_gross: d(price),
    items: [
      {
        id: `${id}-line`,
        revenue_group_id: null,
        quantity: d('1'),
        unit_price: d(price),
        line_total: d(price),
        line_discount_type: null,
        line_discount_value: null,
        tax_rate: d('20'),
      },
    ],
    ...links,
  };
}

function setup() {
  const invoices = [
    invoice('workshop', '100.00', { workshop_order_id: 'wo' }),
    invoice('car', '1000.00', { vehicle_sale_id: 'vs' }),
    invoice('counter', '10.00'),
  ];
  const getRevenueReport = jest.fn((params: GetRevenueReportParams) =>
    Promise.resolve(
      aggregateRevenueReport({
        period: { from: params.from, to: params.to, timezone: TIME_ZONE },
        site_id: params.site_id ?? null,
        invoices,
        creditNotes: [
          {
            id: 'credit',
            total_net: d('10.00'),
            total_tax: d('2.00'),
            total_gross: d('12.00'),
            snapshot: null,
            original_invoice: {
              workshop_order_id: null,
              vehicle_sale_id: null,
              tax_mode: InvoiceTaxMode.STANDARD,
              total_tax: d('2.00'),
            },
            items: [
              {
                snapshot: { net: '10.00', tax: '2.00', gross: '12.00' },
                original_invoice_item: { revenue_group_id: null },
              },
            ],
          },
        ],
        includeDocuments: params.include_documents,
      }),
    ),
  );
  const customer = {
    company_name: null,
    first_name: 'Erika',
    last_name: 'Muster',
  };
  const prisma = {
    site: {
      findFirst: jest.fn(() =>
        Promise.resolve({ id: 'site-1', name: 'Main', timezone: TIME_ZONE }),
      ),
    },
    invoice: {
      findMany: jest.fn(() =>
        Promise.resolve(
          invoices.map((row, index) => ({
            id: row.id,
            invoice_number: `RE-${index + 1}`,
            // 23:30 UTC is already the next day in Vienna.
            date: new Date('2026-03-09T23:30:00.000Z'),
            customer,
          })),
        ),
      ),
    },
    creditNote: {
      findMany: jest.fn(() =>
        Promise.resolve([
          {
            id: 'credit',
            credit_number: 'GS-1',
            date: new Date('2026-03-10T00:00:00.000Z'),
            original_invoice: { customer },
          },
        ]),
      ),
    },
    workshopOrder: { findMany: jest.fn(() => Promise.resolve([])) },
    auditLog: { findMany: jest.fn(() => Promise.resolve([])) },
  };
  const tenantContext = { getTenantId: () => Promise.resolve('tenant-1') };
  const service = new RevenueStatementService(
    prisma as never,
    tenantContext as never,
    { getSiteId: () => Promise.resolve('site-1') } as never,
    { getRevenueReport } as never,
  );
  return { service, getRevenueReport, prisma, tenantContext };
}

describe('RevenueStatementService (AUT-4415)', () => {
  it('splits by source, shows credit notes separately and the document list sums to the totals', async () => {
    const { service } = setup();

    const result = await service.getStatement({
      from: '2026-03-10',
      to: '2026-03-10',
    });

    expect(result.totals).toEqual({
      net: '1100.00',
      vat: '220.00',
      gross: '1320.00',
    });
    expect(result.invoiced.gross).toBe('1332.00');
    expect(result.credited).toEqual({
      net: '-10.00',
      vat: '-2.00',
      gross: '-12.00',
    });
    expect(result.by_source.map((row) => [row.source, row.net])).toEqual([
      ['workshop', '100.00'],
      ['vehicle_sales', '1000.00'],
      ['other', '0.00'],
    ]);
    expect(result.documents.map((row) => [row.number, row.kind])).toEqual([
      ['GS-1', 'credit_note'],
      ['RE-1', 'invoice'],
      ['RE-2', 'invoice'],
      ['RE-3', 'invoice'],
    ]);
    expect(result.documents[1]).toMatchObject({
      date: '2026-03-10',
      customer_name: 'Erika Muster',
      net: '100.00',
      vat: '20.00',
      gross: '120.00',
    });
    for (const key of ['net', 'vat', 'gross'] as const) {
      const sum = result.documents.reduce(
        (total, row) => total.add(row[key]),
        d('0'),
      );
      expect(sum.toFixed(2)).toBe(result.totals[key]);
    }
  });

  it('lists a reversal as its own document and adds it back (AUT-2954)', () => {
    const credit = {
      id: 'credit',
      total_net: d('10.00'),
      total_tax: d('2.00'),
      total_gross: d('12.00'),
      snapshot: null,
      original_invoice: {
        workshop_order_id: null,
        vehicle_sale_id: null,
        tax_mode: InvoiceTaxMode.STANDARD,
        total_tax: d('2.00'),
      },
      items: [
        {
          snapshot: { net: '10.00', tax: '2.00', gross: '12.00' },
          original_invoice_item: { revenue_group_id: null },
        },
      ],
    };

    const report = aggregateRevenueReport({
      period: { from: '2026-03-10', to: '2026-03-10', timezone: TIME_ZONE },
      site_id: 'site-1',
      invoices: [],
      creditNotes: [credit, { ...credit, reversal: true }],
      includeDocuments: true,
    });

    expect(
      report.documents?.map((row) => [row.kind, row.gross.toFixed(2)]),
    ).toEqual([
      ['credit_note', '-12.00'],
      ['credit_note_reversal', '12.00'],
    ]);
    expect(report.totals.gross.toFixed(2)).toBe('0.00');
  });

  it('asks for the same figures as the weekly report of the same period', async () => {
    const { service, getRevenueReport, prisma, tenantContext } = setup();
    const weekly = new WeeklyReportDataService(
      prisma as never,
      tenantContext as never,
      { getRevenueReport } as never,
      { getReport: () => Promise.resolve({}) } as never,
    );
    const period = { from: '2026-03-02', to: '2026-03-08' };

    const report = await weekly.load({
      siteId: 'site-1',
      timeZone: TIME_ZONE,
      period: period as never,
    });
    const page = await service.getStatement({ ...period, site_id: 'site-1' });

    const [weeklyCall, pageCall] = getRevenueReport.mock.calls.map(
      ([params]) => params,
    );
    expect(pageCall).toEqual({ ...weeklyCall, include_documents: true });
    expect(page.totals.gross).toBe(report.revenue.totals.gross.toFixed(2));
  });

  it('defaults to today at the site', async () => {
    jest.useFakeTimers({ now: new Date('2026-03-09T23:30:00.000Z') });
    try {
      const { service } = setup();
      const result = await service.getStatement({});
      expect(result.period).toEqual({ from: '2026-03-10', to: '2026-03-10' });
    } finally {
      jest.useRealTimers();
    }
  });
});
