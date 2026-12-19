import { BadRequestException } from '@nestjs/common';

export const WORKSHOP_TIMEZONE_INVALID = 'WORKSHOP_TIMEZONE_INVALID';
export const WORKSHOP_SLOT_MINUTES_INVALID = 'WORKSHOP_SLOT_MINUTES_INVALID';
export const WORKSHOP_OPENING_HOURS_INCOMPLETE =
  'WORKSHOP_OPENING_HOURS_INCOMPLETE';
export const WORKSHOP_CLOSE_BEFORE_OPEN = 'WORKSHOP_CLOSE_BEFORE_OPEN';
export const WORKSHOP_BREAK_OUTSIDE_HOURS = 'WORKSHOP_BREAK_OUTSIDE_HOURS';

/** Language-neutral 400 for the settings/site opening-hours rules: the client translates the code (AUT-2477). */
export function openingHoursError(
  code: string,
  field?: string,
): BadRequestException {
  return new BadRequestException({
    code,
    message: code,
    ...(field ? { field_issues: [{ field, code: 'invalid' }] } : {}),
  });
}
