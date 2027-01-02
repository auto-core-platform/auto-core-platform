import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { ImportRowAction } from '@prisma/client';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import {
  assertPriceJumpsAccepted,
  assertPriceLossesAccepted,
  assessImportPrices,
} from './import-price-check.js';
import type { ImportApplyRow } from './import-type-handler.js';
import { computeDryRunTotals } from './import-totals.util.js';

function row(
  rowNo: number,
  normalized: Record<string, unknown>,
  action: ImportRowAction = ImportRowAction.UPDATE,
): ImportApplyRow {
  return {
    row_no: rowNo,
    action,
    entity_id: null,
    external_id: null,
    normalized_json: normalized,
  } as ImportApplyRow;
}

function codes(cost: number | null, retail: number, ruleApplied = false) {
  return assessImportPrices(cost, retail, ruleApplied).warnings.map(
    (warning) => warning.code,
  );
}

describe('import price check', () => {
  it.each([
    ['sales price below cost', 400, 350, false, 'BELOW_COST'],
    ['sales price below cost despite a rule', 400, 350, true, 'BELOW_COST'],
    ['sales price equal to cost without a rule', 20, 20, false, 'NO_MARKUP'],
    ['a rule with 0 % markup', 20, 20, true, null],
    ['zero prices even with a rule', 0, 0, true, 'NO_MARKUP'],
    ['a markup', 20, 25, false, null],
    ['a missing cost price', null, 25, false, null],
  ] as const)('%s', (_label, cost, retail, ruleApplied, expected) => {
    expect(assessImportPrices(cost, retail, ruleApplied).check).toBe(expected);
  });

  it('warns about a cost price of zero even when the sales price is higher', () => {
    expect(codes(0, 10)).toEqual([IMPORT_ERROR_CODES.ZERO_COST]);
    expect(codes(0, 0)).toEqual([
      IMPORT_ERROR_CODES.ZERO_COST,
      IMPORT_ERROR_CODES.PRICE_NO_MARKUP,
    ]);
  });

  const lossRows = [
    row(1, { price_check: 'BELOW_COST' }),
    row(2, { price_check: 'NO_MARKUP' }),
    row(3, { price_check: null }),
    row(4, { price_check: 'BELOW_COST' }, ImportRowAction.ERROR),
  ];

  it.each([
    ['nothing is confirmed', undefined],
    ['only one row is confirmed', { accepted_loss_row_numbers: [1] }],
    ['only price jumps are accepted', { accept_all_price_jumps: true }],
  ])('refuses loss rows when %s', (_label, options) => {
    expect(() => assertPriceLossesAccepted(lossRows, options)).toThrow(
      BadRequestException,
    );
  });

  it.each([
    ['all of them', { accept_all_price_losses: true }],
    ['each row', { accepted_loss_row_numbers: [1, 2] }],
  ])('applies loss rows after confirming %s', (_label, options) => {
    expect(() => assertPriceLossesAccepted(lossRows, options)).not.toThrow();
  });

  it('does not let a loss confirmation accept a price jump', () => {
    expect(() =>
      assertPriceJumpsAccepted([row(1, { price_jump_flagged: true })], {
        accept_all_price_losses: true,
        accepted_loss_row_numbers: [1],
      }),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: IMPORT_ERROR_CODES.PRICE_JUMP_REQUIRES_ACCEPTANCE,
        }),
      }),
    );
  });

  it('counts loss rows in the dry-run totals only when there are any', () => {
    const planned = (check: string | null) => ({
      action: ImportRowAction.UPDATE,
      normalized: { price_check: check },
    });
    expect(
      computeDryRunTotals([planned('BELOW_COST'), planned('NO_MARKUP')]),
    ).toMatchObject({ price_below_cost: 1, price_no_markup: 1 });
    expect(computeDryRunTotals([planned(null)])).not.toHaveProperty(
      'price_below_cost',
    );
  });
});
