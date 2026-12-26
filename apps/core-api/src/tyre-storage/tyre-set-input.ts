import { BadRequestException } from '@nestjs/common';
import { parseTyreDot } from '../tyre-measurement/tyre-dot.js';
import { siteDay } from '../common/i18n/vienna-date-time.js';

const DOT_ERROR_CODES = new Set([
  'TYRE_DOT_INVALID_FORMAT',
  'TYRE_DOT_INVALID_WEEK',
  'TYRE_DOT_FUTURE_DATE',
]);

type TyreSetInput = {
  label?: string;
  dotCodes?: string[];
  plannedSwapOn?: string | null;
};

/** Trims the label and rejects an empty one. */
export function normalizeTyreSetLabel(label: string): string {
  const trimmed = label.trim();
  if (!trimmed) {
    throw new BadRequestException({ code: 'TYRE_SET_LABEL_REQUIRED' });
  }
  return trimmed;
}

function assertDotCodes(dotCodes: string[], now: Date): void {
  for (const dot of dotCodes) {
    // Blank entries are position placeholders (e.g. from the depot scanner).
    if (!dot.trim()) continue;
    try {
      parseTyreDot(dot, now);
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      throw new BadRequestException({
        code: DOT_ERROR_CODES.has(code) ? code : 'TYRE_DOT_INVALID_FORMAT',
      });
    }
  }
}

function assertSwapDateNotPast(plannedSwapOn: string, now: Date): void {
  if (plannedSwapOn.slice(0, 10) < siteDay(now)) {
    throw new BadRequestException({ code: 'TYRE_SET_SWAP_DATE_PAST' });
  }
}

/** Domain checks for create/update input that class-validator cannot express. */
export function assertTyreSetInput(input: TyreSetInput, now: Date): void {
  if (input.label !== undefined) normalizeTyreSetLabel(input.label);
  if (input.dotCodes) assertDotCodes(input.dotCodes, now);
  if (input.plannedSwapOn) assertSwapDateNotPast(input.plannedSwapOn, now);
}
