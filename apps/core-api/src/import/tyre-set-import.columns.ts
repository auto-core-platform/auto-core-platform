import { cell, invalidIssue } from './canonical-csv-cell.util.js';
import { parseImportAmount } from './import-german-values.js';
import type { ImportRowIssue } from './import.types.js';

const POSITION_COLUMNS = [
  ['FL', 'fl'],
  ['FR', 'fr'],
  ['RL', 'rl'],
  ['RR', 'rr'],
] as const;

/** DOT week and year (WWYY), not after the cutoff year. */
export function isValidDotCode(raw: string, cutoffYear: number): boolean {
  const week = Number(raw.slice(0, 2));
  const year = 2000 + Number(raw.slice(2, 4));
  return /^\d{4}$/.test(raw) && week >= 1 && week <= 53 && year <= cutoffYear;
}

function readTread(
  raw: string,
  field: string,
  issues: ImportRowIssue[],
): string | null {
  if (!raw) return null;
  const depth = parseImportAmount(raw);
  if (depth === null || depth > 20) {
    issues.push(invalidIssue(field, `${field} must be between 0 and 20 mm`));
    return null;
  }
  return depth.toFixed(2);
}

function readDot(
  raw: string,
  field: string,
  cutoffYear: number,
  issues: ImportRowIssue[],
): string | null {
  if (!raw) return null;
  if (!isValidDotCode(raw, cutoffYear)) {
    issues.push(invalidIssue(field, `${field} must be 4 digits (WWYY)`));
    return null;
  }
  return raw;
}

/**
 * The `positions_json` text of a row: either the JSON cell itself or the one built
 * from the per-wheel tread depth and DOT columns. Both at once is an error.
 */
export function readPositionsText(
  record: Record<string, string>,
  mapping: Record<string, string>,
  cutoffYear: number,
  issues: ImportRowIssue[],
): string {
  const json = cell(record, mapping, 'positions_json');
  const positions: Record<string, unknown> = {};
  let filled = false;
  for (const [position, suffix] of POSITION_COLUMNS) {
    const treadField = `tread_depth_${suffix}`;
    const dotField = `dot_code_${suffix}`;
    const rawTread = cell(record, mapping, treadField);
    const rawDot = cell(record, mapping, dotField);
    if (!rawTread && !rawDot) continue;
    filled = true;
    const tread = readTread(rawTread, treadField, issues);
    const dot = readDot(rawDot, dotField, cutoffYear, issues);
    positions[position] = {
      brand: null,
      model: null,
      dimension: null,
      dot_code: dot,
      tread_depth_mm: tread,
    };
  }
  if (!filled) return json;
  if (json) {
    issues.push(
      invalidIssue(
        'positions_json',
        'Use either positions_json or the per-wheel columns, not both',
      ),
    );
    return '';
  }
  return JSON.stringify(positions);
}
