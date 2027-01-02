import { beforeAll, describe, expect, it } from 'vitest';
import {
  inspectPdf,
  installTypst,
  logoPng,
} from '../../pdf-typst/typst-pdf.spec.support.js';
import { TypstRenderer } from '../../pdf-typst/typst-renderer.js';
import type { WeeklyReportData } from './weekly-report-data.service.js';
import { buildWeeklyReportDocument } from './weekly-report-pdf.document.js';
import { countPdfPages } from './weekly-report-format.util.js';
import { WeeklyReportPdfRenderer } from './weekly-report-pdf.renderer.js';

const report = (overrides: Partial<WeeklyReportData> = {}): WeeklyReportData =>
  ({
    site: { id: 's1', name: 'Standort Wien', timezone: 'Europe/Vienna' },
    period: {
      from: '2026-03-02',
      to: '2026-03-08',
      iso_week: '2026-W10',
    },
    revenue: {
      totals: { net: '100.00', vat: '20.00', gross: '120.00' },
      by_source: [
        { source: 'workshop', net: '100.00', vat: '20.00', gross: '120.00' },
      ],
      by_revenue_group: [
        { name: 'Arbeit', net: '100.00', vat: '20.00', gross: '120.00' },
      ],
      invoice_count: 3,
    },
    workshop_kpis: {
      totals: {
        utilisation_percent: '75.5',
        productivity_percent: null,
        average_net_revenue_per_order: '33.33',
        closed_orders: 3,
      },
      parts_turnover: { turnover: '1.5' },
    },
    open_estimates: [
      {
        order_number: 'WO-1',
        estimate_number: 'KVA-1',
        sent_at: '2026-03-03T09:00:00.000Z',
        valid_until: null,
        total_gross: '250.00',
      },
    ],
    completed_orders: [
      {
        order_number: 'WO-2',
        completed_at: '2026-03-04T12:00:00.000Z',
        vehicle_label: 'Demo Roadster · W-DEMO-1',
      },
    ],
    ...overrides,
  }) as WeeklyReportData;

describe('WeeklyReportPdfRenderer', () => {
  const renderer = new WeeklyReportPdfRenderer(new TypstRenderer());

  beforeAll(() => {
    installTypst();
  }, 180_000);

  it('prints revenue, KPIs, open estimates and completed orders with the workshop logo', async () => {
    const pdf = await renderer.render('tenant-a', report(), logoPng);
    const { pages } = await inspectPdf(pdf);
    const text = pages.map((page) => page.text).join(' ');

    for (const expected of [
      'Wochenbericht',
      'Standort Wien',
      'Werkstatt',
      'Arbeit',
      'Rechnungen im Zeitraum: 3',
      '75,5 %',
      'KVA-1',
      'Demo Roadster · W-DEMO-1',
    ]) {
      expect(text).toContain(expected);
    }
    expect(pages[0]?.images).toBe(1);
    expect(countPdfPages(pdf)).toBe(pages.length);
  });

  it('prints the current revenue group names and "Ohne Erlösgruppe" like the revenue report (AUT-2595)', () => {
    const amounts = { net: '100.00', vat: '20.00', gross: '120.00' };
    const { snapshot } = buildWeeklyReportDocument(
      'tenant-a',
      report({
        revenue: {
          ...report().revenue,
          by_revenue_group: [
            { revenue_group_id: 4, name: 'Arbeit 20%', ...amounts },
            { revenue_group_id: null, name: 'Ohne Erlösgruppe', ...amounts },
          ],
        } as unknown as WeeklyReportData['revenue'],
      }),
      new Date('2026-03-09T08:00:00.000Z'),
    );
    const blocks = JSON.stringify(snapshot.blocks);

    expect(blocks).toContain('"Arbeit 20%"');
    expect(blocks).toContain('"Ohne Erlösgruppe"');
    expect(blocks).not.toContain('"Other"');
  });

  it('says so for every empty list', async () => {
    const { pages } = await inspectPdf(
      await renderer.render(
        'tenant-a',
        report({
          revenue: { ...report().revenue, by_revenue_group: [] },
          open_estimates: [],
          completed_orders: [],
        }),
      ),
    );
    const text = pages.map((page) => page.text).join(' ');

    expect(text).toContain('Keine Umsätze im Zeitraum');
    expect(text).toContain('Keine offenen KVA-Freigaben');
    expect(text).toContain('Keine abgeschlossenen Aufträge im Zeitraum');
  });

  it('counts the pages of a long report', async () => {
    const completed_orders = Array.from({ length: 120 }, (_, index) => ({
      ...report().completed_orders[0],
      order_number: `WO-${index}`,
    }));
    const pdf = await renderer.render('tenant-a', report({ completed_orders }));
    const { pages } = await inspectPdf(pdf);

    expect(pages.length).toBeGreaterThan(1);
    expect(countPdfPages(pdf)).toBe(pages.length);
  });
});
