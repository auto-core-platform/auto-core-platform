import { UnprocessableEntityException } from '@nestjs/common';
import { parseCsvFile } from '../import/csv-parse.util.js';
import type { WarrantyBrandConfig } from './warranty-field.catalog.js';

export const WARRANTY_ANSWER_INVALID = 'WARRANTY_ANSWER_FILE_INVALID';

export interface WarrantyAnswerRow {
  number: string;
  outcome: 'APPROVED' | 'REJECTED' | null;
  /** `1234.50`; null when the file names none; undefined when it is not readable. */
  amount: string | null | undefined;
  reason: string | null;
}

/** `1234.5`, `1.234,50` and `1,234.50`: the last separator is the decimal one. */
export function parseAnswerAmount(raw: string): string | null | undefined {
  const text = raw.replace(/[\s€]|EUR/g, '');
  if (!text) return null;
  const match = /^(\d{1,3}(?:[.,]\d{3})*|\d+)(?:[.,](\d{1,2}))?$/.exec(text);
  if (!match) return undefined;
  const whole = match[1].replace(/[.,]/g, '');
  const value = Number(`${whole}.${match[2] ?? '0'}`);
  return value <= 1_000_000 ? value.toFixed(2) : undefined;
}

function refuse(message: string): never {
  throw new UnprocessableEntityException({
    code: WARRANTY_ANSWER_INVALID,
    message,
  });
}

const normalize = (value: string) => value.trim().toLowerCase();

/** Reads the manufacturer's answer file with the column assignment of the brand. */
export function parseWarrantyAnswers(
  buffer: Buffer,
  columns: NonNullable<WarrantyBrandConfig['answer']>,
): WarrantyAnswerRow[] {
  const { headers, rows } = parseCsvFile(buffer);
  const position = (name: string | undefined): number => {
    if (!name) return -1;
    const index = headers.map(normalize).indexOf(normalize(name));
    return index >= 0 ? index : refuse(`The file has no column "${name}".`);
  };
  const number = position(columns.numberColumn);
  const status = position(columns.statusColumn);
  const amount = position(columns.amountColumn);
  const reason = position(columns.reasonColumn);
  const approved = columns.approvedValues.map(normalize);
  const rejected = columns.rejectedValues.map(normalize);
  const outcome = (value: string): WarrantyAnswerRow['outcome'] => {
    if (approved.includes(value)) return 'APPROVED';
    return rejected.includes(value) ? 'REJECTED' : null;
  };
  if (rows.length > 2000) refuse('The file has more than 2000 lines.');
  return rows
    .map((cells) => ({
      number: (cells[number] ?? '').trim(),
      outcome: outcome(normalize(cells[status] ?? '')),
      amount: parseAnswerAmount(cells[amount] ?? ''),
      reason: (cells[reason] ?? '').trim().slice(0, 2000) || null,
    }))
    .filter((row) => row.number);
}

/**
 * One row per claim number, so that reading the same file again changes nothing: repeated equal rows
 * count once, and a number whose rows disagree is not applied at all.
 */
export function mergeAnswerRows(rows: readonly WarrantyAnswerRow[]): {
  rows: WarrantyAnswerRow[];
  conflicting: string[];
} {
  const byNumber = new Map<string, WarrantyAnswerRow[]>();
  for (const row of rows) {
    byNumber.set(row.number, [...(byNumber.get(row.number) ?? []), row]);
  }
  const merged: WarrantyAnswerRow[] = [];
  const conflicting: string[] = [];
  for (const [number, same] of byNumber) {
    const versions = new Set(same.map((row) => JSON.stringify(row)));
    if (versions.size === 1) merged.push(same[0]);
    else conflicting.push(number);
  }
  return { rows: merged, conflicting };
}
