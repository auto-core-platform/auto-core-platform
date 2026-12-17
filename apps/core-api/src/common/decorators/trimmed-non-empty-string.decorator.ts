import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

/**
 * Error codes a master-data field reports. `summary` is the top-level `code` of the 400, `blank` and `tooLong` are
 * the per-field issue codes in `field_issues` (see `createGlobalValidationPipe`).
 */
export type TrimmedTextErrorCodes = {
  summary: string;
  blank: string;
  tooLong: string;
  /** When set, a too-long value answers with `tooLong` as top-level `code` plus `max` (AUT-2584). */
  tooLongCarriesMax?: boolean;
};

/** Shared codes for master-data names and codes (legal entity, site, bay, labor category). */
export const MASTER_DATA_TEXT_ERROR_CODES: TrimmedTextErrorCodes = {
  summary: 'MASTER_DATA_VALIDATION_FAILED',
  blank: 'MASTER_DATA_FIELD_BLANK',
  tooLong: 'MASTER_DATA_FIELD_TOO_LONG',
  tooLongCarriesMax: true,
};

/**
 * Master-data text field: trimmed before validation, then must be non-empty and at most `maxLength` characters.
 * Whitespace-only input is rejected with a field error (400) instead of being stored as a blank record.
 */
export function TrimmedNonEmptyString(
  maxLength: number,
  codes?: TrimmedTextErrorCodes,
): PropertyDecorator {
  return applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? value.trim() : value,
    ),
    IsString(),
    IsNotEmpty({
      message: '$property must not be blank',
      context: codes && { summary: codes.summary, code: codes.blank },
    }),
    MaxLength(maxLength, {
      message: `$property must be at most ${maxLength} characters`,
      context: codes && {
        summary: codes.tooLongCarriesMax ? codes.tooLong : codes.summary,
        code: codes.tooLong,
        ...(codes.tooLongCarriesMax ? { params: { max: maxLength } } : {}),
      },
    }),
  );
}
