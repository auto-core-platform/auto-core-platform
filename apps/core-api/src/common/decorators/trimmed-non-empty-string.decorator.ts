import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

/**
 * Master-data text field: trimmed before validation, then must be non-empty and at most `maxLength` characters.
 * Whitespace-only input is rejected with a field error (400) instead of being stored as a blank record.
 */
export function TrimmedNonEmptyString(maxLength: number): PropertyDecorator {
  return applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? value.trim() : value,
    ),
    IsString(),
    IsNotEmpty({ message: '$property must not be blank' }),
    MaxLength(maxLength, {
      message: `$property must be at most ${maxLength} characters`,
    }),
  );
}
