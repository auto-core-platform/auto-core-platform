import { BadRequestException } from '@nestjs/common';
import { ImportRowAction } from '@prisma/client';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import type { ImportApplyRow } from './import-type-handler.js';
import type { ImportJobOptions, ImportRowIssue } from './import.types.js';

/** A planned price that loses money or earns none; such a row needs a confirmation. */
export type ImportPriceCheck = 'BELOW_COST' | 'NO_MARKUP';

export const IMPORT_PRICE_CHECKS: ReadonlyArray<ImportPriceCheck> = [
  'BELOW_COST',
  'NO_MARKUP',
];

export type ImportPriceAssessment = {
  check: ImportPriceCheck | null;
  warnings: ImportRowIssue[];
};

/** Compare in ten-thousandths: purchase prices have 4 decimals (AUT-3264). */
function toUnits(value: number): number {
  return Math.round(value * 10_000);
}

function priceCheckOf(
  cost: number,
  retail: number,
  ruleApplied: boolean,
): ImportPriceCheck | null {
  if (retail < cost) return 'BELOW_COST';
  if (retail > cost) return null;
  // A matched margin rule with 0 % markup is intended, a sales price of zero is not.
  return ruleApplied && retail > 0 ? null : 'NO_MARKUP';
}

const PRICE_CHECK_ISSUES: Record<ImportPriceCheck, ImportRowIssue> = {
  BELOW_COST: {
    code: IMPORT_ERROR_CODES.PRICE_BELOW_COST,
    message: 'Verkaufspreis liegt unter dem Einkaufspreis',
    field: 'retail_price',
  },
  NO_MARKUP: {
    code: IMPORT_ERROR_CODES.PRICE_NO_MARKUP,
    message: 'Verkaufspreis entspricht dem Einkaufspreis (ohne Aufschlag)',
    field: 'retail_price',
  },
};

/** Checks the prices a row would write. Without a cost price there is nothing to compare. */
export function assessImportPrices(
  cost: number | null,
  retail: number,
  ruleApplied = false,
): ImportPriceAssessment {
  if (cost === null) return { check: null, warnings: [] };
  const costUnits = toUnits(cost);
  const check = priceCheckOf(costUnits, toUnits(retail), ruleApplied);
  const warnings: ImportRowIssue[] = [];
  if (costUnits === 0) {
    warnings.push({
      code: IMPORT_ERROR_CODES.ZERO_COST,
      message: 'Einkaufspreis ist 0',
      field: 'cost_price',
    });
  }
  if (check) warnings.push(PRICE_CHECK_ISSUES[check]);
  return { check, warnings };
}

type RowAcceptance = {
  /** Flag on the planned row that asks for a confirmation. */
  isFlagged: (normalized: Record<string, unknown>) => boolean;
  allAccepted: boolean;
  acceptedRows: ReadonlySet<number>;
  code: string;
  message: string;
};

function assertRowsAccepted(
  rows: ImportApplyRow[],
  acceptance: RowAcceptance,
): void {
  if (acceptance.allAccepted) return;
  const open = rows.some((row) => {
    if (row.action === ImportRowAction.ERROR) return false;
    const normalized = (row.normalized_json ?? {}) as Record<string, unknown>;
    return (
      acceptance.isFlagged(normalized) &&
      !acceptance.acceptedRows.has(row.row_no)
    );
  });
  if (open) {
    throw new BadRequestException({
      code: acceptance.code,
      message: acceptance.message,
    });
  }
}

function rowSet(rowNumbers: number[] | undefined): ReadonlySet<number> {
  return new Set(Array.isArray(rowNumbers) ? rowNumbers : []);
}

/** Loss rows may only be applied when the apply request confirms them. */
export function assertPriceLossesAccepted(
  rows: ImportApplyRow[],
  applyOptions?: ImportJobOptions,
): void {
  assertRowsAccepted(rows, {
    isFlagged: (normalized) =>
      IMPORT_PRICE_CHECKS.includes(normalized.price_check as ImportPriceCheck),
    allAccepted: applyOptions?.accept_all_price_losses === true,
    acceptedRows: rowSet(applyOptions?.accepted_loss_row_numbers),
    code: IMPORT_ERROR_CODES.PRICE_LOSS_REQUIRES_ACCEPTANCE,
    message: 'Rows priced at or below cost must be accepted',
  });
}

/** Price jumps above the threshold need their own confirmation. */
export function assertPriceJumpsAccepted(
  rows: ImportApplyRow[],
  applyOptions?: ImportJobOptions,
): void {
  assertRowsAccepted(rows, {
    isFlagged: (normalized) => normalized.price_jump_flagged === true,
    allAccepted: applyOptions?.accept_all_price_jumps === true,
    acceptedRows: rowSet(applyOptions?.accepted_row_numbers),
    code: IMPORT_ERROR_CODES.PRICE_JUMP_REQUIRES_ACCEPTANCE,
    message: 'Price changes exceeding threshold must be accepted',
  });
}
