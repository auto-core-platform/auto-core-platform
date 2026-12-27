import type { RevenueReportAmounts } from '../../finance/finance-revenue-report.types.js';
import {
  isoDay,
  logoBranding,
  type TypstBlock,
  type TypstDocument,
  type TypstTableColumn,
} from '../../pdf-typst/typst-document.js';
import type { WeeklyReportData } from './weekly-report-data.service.js';
import {
  formatDecimalString,
  formatEurAmount,
  formatNumberString,
  formatPercent,
} from './weekly-report-format.util.js';
import {
  formatSiteLocalDateTime,
  periodLabelForPdf,
} from './weekly-report-period.util.js';

const text = (label: string, width_mm: number | null = null) =>
  ({ label, width_mm, align: 'left' }) satisfies TypstTableColumn;
const amount = (label: string, width_mm = 32) =>
  ({ label, width_mm, align: 'right' }) satisfies TypstTableColumn;

function sourceLabel(source: string): string {
  switch (source) {
    case 'workshop':
      return 'Werkstatt';
    case 'vehicle_sales':
      return 'Fahrzeugverkauf';
    case 'other':
      return 'Sonstiges';
    default:
      return source;
  }
}

/** A table, or the sentence that says why there is nothing to list. */
function tableOrEmpty(
  columns: TypstTableColumn[],
  rows: string[][],
  empty: string,
): TypstBlock {
  return rows.length === 0
    ? { type: 'text', text: empty, style: 'muted' }
    : { type: 'table', columns, rows: rows.map((cells) => ({ cells })) };
}

const amountCells = (row: RevenueReportAmounts): string[] =>
  [row.net, row.vat, row.gross].map((value) => formatEurAmount(value));

function revenueBlocks(revenue: WeeklyReportData['revenue']): TypstBlock[] {
  const amounts = [amount('Netto'), amount('USt'), amount('Brutto')];
  return [
    { type: 'section', text: 'Umsatz' },
    {
      type: 'table',
      columns: [text('Quelle'), ...amounts],
      rows: [
        {
          cells: ['Gesamt', ...amountCells(revenue.totals)],
          style: 'strong',
        },
        ...revenue.by_source.map((row) => ({
          cells: [sourceLabel(row.source), ...amountCells(row)],
        })),
      ],
    },
    tableOrEmpty(
      [text('Umsatzgruppe'), ...amounts],
      revenue.by_revenue_group.map((row) => [row.name, ...amountCells(row)]),
      'Keine Umsätze im Zeitraum',
    ),
    {
      type: 'text',
      text: `Rechnungen im Zeitraum: ${revenue.invoice_count}`,
      style: 'muted',
    },
  ];
}

function kpiBlocks(kpis: WeeklyReportData['workshop_kpis']): TypstBlock[] {
  const { totals } = kpis;
  return [
    { type: 'section', text: 'Werkstatt-KPIs' },
    {
      type: 'fields',
      label_width_mm: 70,
      rows: [
        {
          label: 'Auslastung',
          value: formatPercent(totals.utilisation_percent),
        },
        {
          label: 'Leistungsgrad',
          value: formatPercent(totals.productivity_percent),
        },
        {
          label: 'Ø Netto-Umsatz pro Auftrag',
          value: formatDecimalString(totals.average_net_revenue_per_order),
        },
        {
          label: 'Abgeschlossene Aufträge (KPI)',
          value: String(totals.closed_orders),
        },
        // Absent without stock.cost.read (AUT-3137).
        ...(kpis.parts_turnover
          ? [
              {
                label: 'Teileumschlag',
                value: formatNumberString(kpis.parts_turnover.turnover),
              },
            ]
          : []),
      ],
    },
  ];
}

export function buildWeeklyReportDocument(
  tenantId: string,
  data: WeeklyReportData,
  generatedAt: Date,
  logoPng?: Buffer,
): TypstDocument {
  const { site, period } = data;
  const periodLabel = periodLabelForPdf(period, site.timezone);
  const local = (value: string) =>
    formatSiteLocalDateTime(new Date(value), site.timezone);
  return {
    logoPng,
    snapshot: {
      schema_version: 2,
      tenant_id: tenantId,
      locale: 'de',
      title: `Wochenbericht ${period.from} ${period.to}`,
      issued_on: isoDay(generatedAt),
      footer: { label: 'Wochenbericht', page_numbers: true },
      watermark: null,
      branding: logoBranding(logoPng),
      blocks: [
        { type: 'title', text: 'Wochenbericht' },
        {
          type: 'text',
          text: `${site.name} · ${periodLabel}\nErstellt am ${formatSiteLocalDateTime(generatedAt, site.timezone)}`,
          style: 'muted',
        },
        ...revenueBlocks(data.revenue),
        ...kpiBlocks(data.workshop_kpis),
        { type: 'section', text: 'Offene Kostenvoranschläge (KVA)' },
        tableOrEmpty(
          [
            text('Auftrag'),
            text('KVA-Nr.'),
            text('Gesendet', 34),
            text('Gültig bis', 34),
            amount('Brutto', 28),
          ],
          data.open_estimates.map((row) => [
            row.order_number,
            row.estimate_number,
            local(row.sent_at),
            row.valid_until ? local(row.valid_until) : '–',
            formatDecimalString(row.total_gross),
          ]),
          'Keine offenen KVA-Freigaben',
        ),
        { type: 'section', text: 'Abgeschlossene Aufträge in der Woche' },
        tableOrEmpty(
          [text('Auftrag', 40), text('Abgeschlossen', 40), text('Fahrzeug')],
          data.completed_orders.map((row) => [
            row.order_number,
            local(row.completed_at),
            row.vehicle_label,
          ]),
          'Keine abgeschlossenen Aufträge im Zeitraum',
        ),
      ],
    },
  };
}
