import { ConflictException } from '@nestjs/common';
import { extraLines, type SaleLine } from './vehicle-sale-line.rules.js';

export const VEHICLE_SALE_LINES_STANDARD_ONLY =
  'VEHICLE_SALE_LINES_STANDARD_ONLY';

export function linesStandardOnly(): ConflictException {
  return new ConflictException({
    code: VEHICLE_SALE_LINES_STANDARD_ONLY,
    message: 'Further positions are only possible on a standard-VAT sale.',
  });
}

/** A margin sale shows one amount without VAT, so it cannot carry lines with their own VAT. */
export function assertNoExtraLines(lines: readonly SaleLine[]): void {
  if (extraLines(lines).length > 0) throw linesStandardOnly();
}
