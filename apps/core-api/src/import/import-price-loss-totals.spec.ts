import { describe, expect, it } from 'vitest';
import { ImportRowAction } from '@prisma/client';
import { mergeDryRunBatchTotals } from './import-background-dry-run.batch.js';
import {
  createResumedApplyTotals,
  priceLossTotals,
} from './import-totals.util.js';
import type { DryRunRowResult, ImportJobTotals } from './import.types.js';

const EMPTY: ImportJobTotals = {
  rows: 0,
  create: 0,
  update: 0,
  skip: 0,
  error: 0,
};

function row(priceCheck?: 'BELOW_COST' | 'NO_MARKUP' | null): DryRunRowResult {
  return {
    row_no: 1,
    external_id: 'A',
    action: ImportRowAction.CREATE,
    entity_id: null,
    errors: [],
    warnings: [],
    normalized: priceCheck === undefined ? null : { price_check: priceCheck },
  };
}

describe('price loss counts of a background import', () => {
  it.each([
    ['no price check', [row(), row(null)], {}, {}],
    ['below cost', [row('BELOW_COST')], {}, { price_below_cost: 1 }],
    ['no markup', [row('NO_MARKUP')], {}, { price_no_markup: 1 }],
    [
      'added to the earlier batches',
      [row('BELOW_COST'), row('NO_MARKUP'), row('NO_MARKUP')],
      { price_below_cost: 3 },
      { price_below_cost: 4, price_no_markup: 2 },
    ],
  ])('counts a dry-run batch: %s', (_name, rows, earlier, expected) => {
    const totals = mergeDryRunBatchTotals(
      { ...EMPTY, ...earlier },
      rows,
      rows.length,
    );

    expect(priceLossTotals(totals)).toEqual(expected);
  });

  it('keeps the counts when an apply resumes', () => {
    const stored = { ...EMPTY, price_below_cost: 2, price_no_markup: 5 };

    expect(createResumedApplyTotals(7, stored)).toEqual({
      ...EMPTY,
      rows: 7,
      price_below_cost: 2,
      price_no_markup: 5,
    });
  });
});

describe('supplier offer count of a background import', () => {
  it('WHEN batches hold offer-only updates THEN they add up', () => {
    const offer: DryRunRowResult = {
      ...row(),
      action: ImportRowAction.UPDATE,
      normalized: { price_scope: 'SUPPLIER_ONLY' },
    };

    const totals = mergeDryRunBatchTotals(
      { ...EMPTY, supplier_offer_only: 2 },
      [offer, row(), offer],
      3,
    );

    expect(totals.supplier_offer_only).toBe(4);
  });
});
