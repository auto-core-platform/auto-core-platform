import { ImportRowAction } from '@prisma/client';
import type { DryRunRowResult } from './import.types.js';
import { addStockValueTotals } from './stock-opening-import.totals.js';

const base = { rows: 0, create: 0, update: 0, skip: 0, error: 0 };

function row(action: ImportRowAction, lineValue?: string): DryRunRowResult {
  return {
    row_no: 2,
    external_id: 'S',
    action,
    entity_id: null,
    errors: [],
    warnings: [],
    normalized: lineValue ? { line_value: lineValue } : null,
  };
}

describe('addStockValueTotals', () => {
  it('sums planned rows and shows the difference to the control sum', () => {
    const totals = addStockValueTotals(
      base,
      [
        row(ImportRowAction.CREATE, '25.00'),
        row(ImportRowAction.SKIP, '5.50'),
        row(ImportRowAction.ERROR),
      ],
      '30.50',
    );
    expect(totals.stock_value).toEqual({
      total: '30.50',
      control: '30.50',
      difference: '0.00',
    });
  });

  it('shows a negative difference and accumulates across pages', () => {
    const first = addStockValueTotals(
      base,
      [row(ImportRowAction.CREATE, '10.00')],
      '20.00',
    );
    const second = addStockValueTotals(
      first,
      [row(ImportRowAction.CREATE, '4.25')],
      '20.00',
    );
    expect(second.stock_value).toEqual({
      total: '14.25',
      control: '20.00',
      difference: '-5.75',
    });
  });

  it('leaves control and difference empty without a manifest sum', () => {
    expect(
      addStockValueTotals(base, [row(ImportRowAction.CREATE, '1.00')], null)
        .stock_value,
    ).toEqual({ total: '1.00', control: null, difference: null });
  });
});
