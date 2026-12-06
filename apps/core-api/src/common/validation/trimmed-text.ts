import { Transform } from 'class-transformer';

/** Trims surrounding whitespace so a required text of spaces fails the not-empty check. */
export function TrimText(): PropertyDecorator {
  return Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );
}

/** Trims surrounding whitespace; an optional text of only spaces becomes null (no value). */
export function TrimTextToNull(): PropertyDecorator {
  return Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  );
}
