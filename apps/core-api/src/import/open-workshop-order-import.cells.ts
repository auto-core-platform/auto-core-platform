import type { ImportRowIssue } from './import.types.js';
import {
  cell,
  invalidIssue,
  parseIsoDay,
  requiredIssue,
} from './canonical-csv-cell.util.js';

const UTC_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;

type DecimalFormat = {
  scale: 2 | 3;
  /** Digits before the point the target column holds. */
  integerDigits: number;
  hint: string;
};

export const MONEY: DecimalFormat = {
  scale: 2,
  integerDigits: 8,
  hint: 'an amount like 100.00',
};
export const QUANTITY: DecimalFormat = {
  scale: 3,
  integerDigits: 7,
  hint: 'a quantity like 1.000',
};
const PERCENT: DecimalFormat = {
  scale: 2,
  integerDigits: 3,
  hint: 'a percentage like 50.00',
};

/** Reads the cells of one row and collects an issue for every malformed one. */
export class CanonicalCellReader {
  readonly issues: ImportRowIssue[] = [];

  constructor(
    private readonly record: Record<string, string>,
    private readonly mapping: Record<string, string>,
  ) {}

  private invalid(field: string, message: string): void {
    this.issues.push(invalidIssue(field, `${field} ${message}`));
  }

  optional(field: string): string | null {
    const value = cell(this.record, this.mapping, field);
    if (value.includes('\0')) {
      this.invalid(field, 'contains a character that cannot be stored');
      return null;
    }
    return value || null;
  }

  required(field: string): string {
    const before = this.issues.length;
    const value = this.optional(field);
    if (value === null && this.issues.length === before) {
      this.issues.push(requiredIssue(field));
    }
    return value ?? '';
  }

  optionalOneOf<T extends string>(
    field: string,
    allowed: readonly T[],
  ): T | null {
    const value = this.optional(field);
    if (value !== null && !(allowed as readonly string[]).includes(value)) {
      this.invalid(field, `must be one of ${allowed.join(', ')}`);
      return null;
    }
    return value as T | null;
  }

  oneOf<T extends string>(field: string, allowed: readonly T[]): T {
    const value = this.optionalOneOf(field, allowed);
    if (value === null && cell(this.record, this.mapping, field) === '') {
      this.issues.push(requiredIssue(field));
    }
    return value ?? allowed[0];
  }

  flag(field: string): boolean {
    return this.oneOf(field, ['false', 'true']) === 'true';
  }

  optionalInteger(field: string, min: number, max: number): number | null {
    const raw = this.optional(field);
    if (raw === null) return null;
    const value = /^\d{1,10}$/.test(raw) ? Number(raw) : Number.NaN;
    if (!(value >= min && value <= max)) {
      this.invalid(field, `must be a whole number from ${min} to ${max}`);
      return null;
    }
    return value;
  }

  integer(field: string, min: number, max: number): number {
    if (this.required(field) === '') return min;
    return this.optionalInteger(field, min, max) ?? min;
  }

  /** Decimal string in canonical form. A minus sign is accepted here; the caller decides what it means. */
  optionalDecimal(field: string, format: DecimalFormat): string | null {
    const raw = this.optional(field);
    if (raw === null) return null;
    const pattern = new RegExp(
      `^-?(0|[1-9]\\d{0,${format.integerDigits - 1}})\\.\\d{${format.scale}}$`,
    );
    if (!pattern.test(raw)) {
      this.invalid(field, `must be ${format.hint}`);
      return null;
    }
    return raw;
  }

  decimal(field: string, format: DecimalFormat): string {
    if (this.required(field) === '') return '0';
    return this.optionalDecimal(field, format) ?? '0';
  }

  optionalPercent(field: string): string | null {
    const value = this.optionalDecimal(field, PERCENT);
    if (value !== null && (Number(value) < 0 || Number(value) > 100)) {
      this.invalid(field, 'must be from 0.00 to 100.00');
      return null;
    }
    return value;
  }

  percent(field: string): string {
    if (this.required(field) === '') return '0';
    return this.optionalPercent(field) ?? '0';
  }

  day(field: string): string {
    const raw = this.required(field);
    if (raw !== '' && parseIsoDay(raw) === null) {
      this.invalid(field, 'must be a YYYY-MM-DD date');
    }
    return raw;
  }

  optionalInstant(field: string): string | null {
    const raw = this.optional(field);
    if (raw === null) return null;
    if (
      !UTC_INSTANT.test(raw) ||
      parseIsoDay(raw.slice(0, 10)) === null ||
      Number.isNaN(Date.parse(raw))
    ) {
      this.invalid(field, 'must be a UTC timestamp like 2026-11-02T08:00:00Z');
      return null;
    }
    return new Date(raw).toISOString();
  }

  /** An issue of the row that is not about one malformed cell. */
  reject(field: string, message: string): void {
    this.invalid(field, message);
  }
}
