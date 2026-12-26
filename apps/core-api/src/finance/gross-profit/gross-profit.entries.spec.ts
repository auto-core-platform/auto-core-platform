import { Prisma, WorkshopLineItemType } from '@prisma/client';
import { describe, expect, it } from '@jest/globals';
import type { RevenueReportDocument } from '../finance-revenue-report.types.js';
import {
  buildEntries,
  rowOfItem,
  type EntryContext,
  type ItemFacts,
} from './gross-profit.entries.js';
import { sumRows, toFigures, totalOfRows } from './gross-profit.figures.js';

const d = (value: number) => new Prisma.Decimal(value);
const item = (overrides: Partial<ItemFacts> = {}): ItemFacts => ({
  quantity: d(2),
  catalogItemId: null,
  lineType: null,
  workshop: true,
  ...overrides,
});

function document(
  kind: RevenueReportDocument['kind'],
  id: string,
  lines: Array<[string | null, number]>,
  source: RevenueReportDocument['source'] = 'workshop',
): RevenueReportDocument {
  const net = lines.reduce((sum, [, value]) => sum + value, 0);
  return {
    id,
    kind,
    source,
    net: d(net),
    vat: d(0),
    gross: d(net),
    lines: lines.map(([invoice_item_id, value]) => ({
      invoice_item_id,
      net: d(value),
    })),
  };
}

const context = (overrides: Partial<EntryContext> = {}): EntryContext => ({
  items: new Map(),
  credits: new Map(),
  costs: new Map(),
  hours: { sold: new Map(), credited: new Map() },
  carCosts: new Map(),
  ...overrides,
});
const noCars = { cost: d(0), grossMargin: d(0) };

describe('gross profit entries (AUT-4519)', () => {
  it('puts each kind of line into its row', () => {
    expect(rowOfItem(item({ lineType: WorkshopLineItemType.LABOR }))).toBe(
      'labour',
    );
    expect(rowOfItem(item({ lineType: WorkshopLineItemType.PART }))).toBe(
      'parts_workshop',
    );
    expect(rowOfItem(item({ lineType: WorkshopLineItemType.FEE }))).toBe(
      'other',
    );
    expect(rowOfItem(item({ catalogItemId: 'x' }))).toBe('parts_workshop');
    expect(rowOfItem(item({ catalogItemId: 'x', workshop: false }))).toBe(
      'parts_counter',
    );
    expect(rowOfItem(item())).toBe('other');
    expect(rowOfItem(undefined)).toBe('other');
  });

  it('counts the stored hours of a fixed-price line, not its quantity (AUT-4352)', () => {
    const items = new Map(
      ['timed', 'fixed', 'untimed'].map((id, index) => [
        id,
        item({
          lineType: WorkshopLineItemType.LABOR,
          quantity: d(1),
          ...(index === 0 ? {} : { hoursPerUnit: d(index === 1 ? 2.5 : 0) }),
        }),
      ]),
    );
    const invoice = document('invoice', 'inv', [
      ['timed', 100],
      ['fixed', 49],
      ['untimed', 20],
    ]);
    const credit = document('credit_note', 'cn', [['fixed', -49]]);
    const hours = (documents: RevenueReportDocument[]) =>
      buildEntries(
        documents,
        context({
          items,
          credits: new Map([
            ['cn', { quantities: new Map([['fixed', d(1)]]) }],
          ]),
        }),
      ).map((entry) => entry.hours.toNumber());

    expect(hours([invoice])).toEqual([1, 2.5, 0]);
    expect(hours([credit])).toEqual([-2.5]);
  });

  it('takes revenue, cost and hours back with a credit note and returns them with its reversal', () => {
    const items = new Map([
      ['labour', item({ lineType: WorkshopLineItemType.LABOR })],
      ['part', item({ lineType: WorkshopLineItemType.PART })],
    ]);
    const quantities = new Map([
      ['labour', d(1)],
      ['part', d(1)],
    ]);
    const entries = buildEntries(
      [
        document('invoice', 'inv', [
          ['labour', 200],
          ['part', 100],
        ]),
        document('credit_note', 'cn', [
          ['labour', -100],
          ['part', -50],
        ]),
        document('credit_note_reversal', 'cn', [
          ['labour', 100],
          ['part', 50],
        ]),
      ],
      context({
        items,
        credits: new Map([['cn', { quantities }]]),
        costs: new Map([['part', { cost: d(40), coverage: d(1) }]]),
      }),
    );
    const rows = sumRows(entries, noCars);

    expect(toFigures(rows.get('labour')!, 'labour')).toMatchObject({
      revenue: '200.00',
      gross_profit: '200.00',
      sold_hours: '2.00',
    });
    expect(
      toFigures(rows.get('parts_workshop')!, 'parts_workshop'),
    ).toMatchObject({ revenue: '100.00', cost: '40.00', percent: '60.0' });
  });

  it('marks a car without a cost basis instead of counting it as profit', () => {
    const entries = buildEntries(
      [
        document('invoice', 'known', [['x', 1000]], 'vehicle_sales'),
        document('invoice', 'imported', [['y', 500]], 'vehicle_sales'),
      ],
      context({ carCosts: new Map([['invoice:known', d(800)]]) }),
    );
    const rows = sumRows(entries, { cost: d(800), grossMargin: d(200) });

    expect(toFigures(rows.get('cars')!, 'cars')).toMatchObject({
      revenue: '1500.00',
      cost: '800.00',
      gross_profit: '200.00',
      percent: '20.0',
      revenue_without_cost: '500.00',
    });
    expect(toFigures(totalOfRows(rows), 'total')).toMatchObject({
      revenue: '1500.00',
      percent: '20.0',
    });
  });

  it('shows no percentage without any revenue of known cost', () => {
    const rows = sumRows(
      buildEntries([document('invoice', 'inv', [[null, 10]])], context()),
      noCars,
    );

    expect(toFigures(rows.get('other')!, 'other')).toMatchObject({
      percent: null,
      revenue_without_cost: '10.00',
    });
  });
});
