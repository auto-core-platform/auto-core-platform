import { Prisma } from '@prisma/client';
import { buildWeeklyReportHtmlDocument } from './weekly-report-pdf.layout.js';
import type { WeeklyReportData } from './weekly-report-data.service.js';

const amounts = (net: string) => ({
  net: new Prisma.Decimal(net),
  vat: new Prisma.Decimal('0'),
  gross: new Prisma.Decimal(net),
});

function reportData(
  rows: WeeklyReportData['revenue']['by_revenue_group'],
): WeeklyReportData {
  return {
    period: {
      from: '2026-10-12',
      to: '2026-10-18',
      iso_week: '2026-W42',
      timezone: 'Europe/Vienna',
    },
    site: { id: 'site-1', name: 'Nord Werkstatt', timezone: 'Europe/Vienna' },
    revenue: {
      period: {
        from: '2026-10-12',
        to: '2026-10-18',
        timezone: 'Europe/Vienna',
      },
      site_id: 'site-1',
      totals: amounts('150'),
      by_source: [],
      by_revenue_group: rows,
      by_cost_bearer: [],
      invoice_count: 2,
    },
    workshop_kpis: {
      totals: {
        utilisation_percent: '50.00',
        productivity_percent: '60.00',
        average_net_revenue_per_order: '100.00',
        closed_orders: 1,
      },
      parts_turnover: { turnover: '1.20' },
    },
    open_estimates: [],
    completed_orders: [],
  } as unknown as WeeklyReportData;
}

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;');

describe('weekly report PDF layout (AUT-2595)', () => {
  it('prints the current group names and "Ohne Erlösgruppe" like the revenue report', () => {
    const html = buildWeeklyReportHtmlDocument(
      reportData([
        { revenue_group_id: 4, name: 'Arbeit 20%', ...amounts('100') },
        { revenue_group_id: null, name: 'Ohne Erlösgruppe', ...amounts('50') },
      ]),
      '',
      escapeHtml,
      null,
    );
    expect(html).toContain('<td>Arbeit 20%</td>');
    expect(html).toContain('<td>Ohne Erlösgruppe</td>');
    expect(html).not.toContain('>Other<');
  });
});
