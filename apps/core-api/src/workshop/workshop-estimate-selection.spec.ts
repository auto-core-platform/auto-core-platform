import { describe, expect, it } from '@jest/globals';
import { Prisma, ShopSuppliesBase } from '@prisma/client';
import {
  buildWorkshopEstimateLines,
  buildWorkshopEstimateTotals,
  type EstimatePricing,
  type EstimateSourceLine,
} from './workshop-estimate-lines.helpers.js';
import {
  buildEstimateSnapshotSelection,
  resolveDeclinedTaskIds,
  selectEstimate,
} from './workshop-estimate-selection.js';
import type { WorkshopEstimateSnapshot } from './workshop-estimate-snapshot.js';

const dec = (value: string | number) => new Prisma.Decimal(value);

const pricing: EstimatePricing = {
  shopSupplies: {
    percent: dec(3),
    base: ShopSuppliesBase.BOTH,
    cap_net: null,
    revenue_group: null,
  },
  tax: { country: 'AT', countryRate: dec(20), defaults: undefined },
} as unknown as EstimatePricing;

function source(id: string, price: string): EstimateSourceLine {
  return {
    id,
    type: 'LABOR',
    item_no: id,
    description: id,
    quantity: dec(1),
    unit_price: dec(price),
    line_discount_type: null,
    line_discount_value: null,
    tax_rate: null,
    part_execution_status: null,
    package_version_id: null,
  };
}

const TASKS = [
  { id: 'brakes', title: 'Bremsen', is_mandatory: false },
  { id: 'oil', title: 'Ölwechsel', is_mandatory: false },
  { id: 'check', title: 'Prüfung', is_mandatory: true },
];

function snapshotOf(): WorkshopEstimateSnapshot {
  const taskOf = new Map([
    ['b1', 'brakes'],
    ['b2', 'brakes'],
    ['o1', 'oil'],
    ['c1', 'check'],
  ]);
  const lines = buildWorkshopEstimateLines(
    [
      source('b1', '100.07'),
      source('b2', '33.33'),
      source('o1', '99.99'),
      source('c1', '10.01'),
    ],
    pricing,
  ).map((line) => {
    const taskId = taskOf.get(line.source_line_id);
    return taskId ? { ...line, task_id: taskId } : line;
  });
  return {
    lines,
    totals: {
      ...buildWorkshopEstimateTotals(lines),
      document_amounts: true,
    },
    selection: buildEstimateSnapshotSelection(
      TASKS,
      lines,
      pricing.shopSupplies,
    ),
  } as unknown as WorkshopEstimateSnapshot;
}

describe('estimate task selection (AUT-3886)', () => {
  it('leaves the sent amounts untouched when nothing is declined', () => {
    const snapshot = snapshotOf();
    const selected = selectEstimate(snapshot, []);
    expect(selected.lines).toBe(snapshot.lines);
    expect(selected.totals).toBe(snapshot.totals);
  });

  it('prices a selection to the cent like an estimate of only those lines, shop supplies included', () => {
    const snapshot = snapshotOf();
    const expected = buildWorkshopEstimateTotals(
      buildWorkshopEstimateLines(
        [
          source('b1', '100.07'),
          source('b2', '33.33'),
          source('c1', '10.01'),
        ],
        pricing,
      ),
    );

    const selected = selectEstimate(snapshot, ['oil']);

    expect(selected.totals).toEqual({ ...expected, document_amounts: true });
    expect(selected.lines.map((line) => line.source_line_id)).toEqual([
      'b1',
      'b2',
      'c1',
      'shop-supplies',
    ]);
    // 3 % of 143.41.
    expect(selected.lines.at(-1)?.net).toBe('4.30');
  });

  it('names tasks by their position and refuses mandatory, unknown and empty selections', () => {
    const snapshot = snapshotOf();
    expect(resolveDeclinedTaskIds(snapshot, ['2', '2'])).toEqual(['oil']);
    expect(resolveDeclinedTaskIds(snapshot, undefined)).toEqual([]);
    const codeOf = (keys: string[]) => {
      try {
        resolveDeclinedTaskIds(snapshot, keys);
      } catch (error) {
        return (error as { getResponse(): { code: string } }).getResponse()
          .code;
      }
      return null;
    };
    expect(codeOf(['3'])).toBe('ESTIMATE_TASK_MANDATORY');
    expect(codeOf(['7'])).toBe('ESTIMATE_SELECTION_INVALID');
    const optionalOnly = {
      ...snapshot,
      selection: {
        ...snapshot.selection!,
        tasks: snapshot.selection!.tasks.slice(0, 2),
      },
    };
    expect(() => resolveDeclinedTaskIds(optionalOnly, ['1', '2'])).toThrow(
      'Nothing is selected',
    );
  });
});

describe('estimate task selection with a EUR discount (AUT-3886, AUT-3889)', () => {
  it('keeps the discount of a kept line in the lines, totals and surcharge', () => {
    const discounted = (price: string): EstimateSourceLine => ({
      ...source('b1', price),
      line_discount_type: 'FLAT_AMOUNT',
      line_discount_value: dec(10),
    });
    const sourcesFor = (brakes: EstimateSourceLine) =>
      buildWorkshopEstimateLines([brakes, source('o1', '50')], pricing).map(
        (line) => ({
          ...line,
          ...(line.source_line_id === 'b1' ? { task_id: 'brakes' } : {}),
          ...(line.source_line_id === 'o1' ? { task_id: 'oil' } : {}),
        }),
      );
    const lines = sourcesFor(discounted('100'));
    const snapshot = {
      lines,
      totals: buildWorkshopEstimateTotals(lines),
      selection: buildEstimateSnapshotSelection(
        TASKS,
        lines,
        pricing.shopSupplies,
      ),
    } as unknown as WorkshopEstimateSnapshot;

    const selected = selectEstimate(snapshot, ['oil']);

    // 100 − 10 = 90, plus 3 % shop supplies on 90.
    expect(selected.lines.map((line) => line.net)).toEqual(['90.00', '2.70']);
    expect(selected.totals.total_net).toBe('92.70');
  });
});
