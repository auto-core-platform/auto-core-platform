import { ImportRowAction, Prisma } from '@prisma/client';
import { MAX_VEHICLE_PRICE } from '../vehicle-stock/dto/vehicle-price-limit.js';
import {
  amountOutOfRangeIssue,
  cell,
  duplicateExternalIdIssue,
  errorRow,
  invalidIssue,
  parseIsoDay,
  requiredIssue,
} from './canonical-csv-cell.util.js';
import { parseImportAmount, toIsoDayText } from './import-german-values.js';
import type { DryRunRowResult, ImportRowIssue } from './import.types.js';

/**
 * The row result that is already decided by the external id: a second row with it in the file, or a
 * record that an earlier import wrote. Null = plan the row.
 */
export function decidedByExternalId(
  rowNo: number,
  externalId: string,
  ctx: {
    externalIdSeenInFile: Map<string, number>;
    importedExternalIds: Set<string>;
  },
): DryRunRowResult | null {
  if (!externalId) return null;
  const duplicate = duplicateExternalIdIssue(
    ctx.externalIdSeenInFile,
    externalId,
    rowNo,
  );
  if (duplicate) return errorRow(rowNo, externalId, [duplicate]);
  if (!ctx.importedExternalIds.has(externalId)) return null;
  return {
    row_no: rowNo,
    external_id: externalId,
    action: ImportRowAction.SKIP,
    entity_id: null,
    errors: [],
    warnings: [],
    normalized: null,
  };
}

/** Reads the typed cells of one row of the vehicle stock opening files and collects what is wrong. */
export class OpeningRowReader {
  readonly errors: ImportRowIssue[] = [];

  constructor(
    private readonly record: Record<string, string>,
    private readonly mapping: Record<string, string>,
  ) {}

  text(field: string): string {
    return cell(this.record, this.mapping, field);
  }

  required(field: string): string {
    const value = this.text(field);
    if (!value) this.errors.push(requiredIssue(field));
    return value;
  }

  /** A required value of a fixed list; the file may write it in any case. */
  choice<T extends string>(field: string, allowed: readonly T[]): T | null {
    const raw = this.required(field);
    if (!raw) return null;
    const value = allowed.find((entry) => entry === raw.toUpperCase());
    if (value === undefined) {
      this.errors.push(
        invalidIssue(field, `${field} must be one of ${allowed.join(', ')}`),
      );
      return null;
    }
    return value;
  }

  /** `YYYY-MM-DD` or `TT.MM.JJJJ`, not after `latest`. */
  day(field: string, latest: string): string | null {
    const raw = this.required(field);
    if (!raw) return null;
    const day = parseIsoDay(toIsoDayText(raw));
    if (day === null) {
      this.errors.push(invalidIssue(field, `${field} must be a date`));
      return null;
    }
    if (day > latest) {
      this.errors.push({
        code: 'IMPORT_VEHICLE_STOCK_DATE_AFTER_CUTOVER',
        message: `${field} is after the cutover date`,
        field,
      });
      return null;
    }
    return day;
  }

  /** Amount with at most two decimals; a leading minus only where `signed`. */
  amount(field: string, signed = false): Prisma.Decimal | null {
    const raw = this.required(field);
    if (!raw) return null;
    const negative = signed && raw.startsWith('-');
    const value = parseImportAmount(negative ? raw.slice(1) : raw);
    if (value === null) {
      this.errors.push(invalidIssue(field, `${field} must be an amount`));
      return null;
    }
    if (value > MAX_VEHICLE_PRICE) {
      this.errors.push(amountOutOfRangeIssue(field));
      return null;
    }
    const amount = new Prisma.Decimal(value.toFixed(2));
    return negative ? amount.negated() : amount;
  }
}
