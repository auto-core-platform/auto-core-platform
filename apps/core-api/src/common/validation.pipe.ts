import {
  BadRequestException,
  StandardSchemaValidationPipe,
  ValidationPipe,
  type PipeTransform,
  type ValidationError,
} from '@nestjs/common';

const PIPE_OPTIONS = {
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: true,
};

type CodedContext = { summary?: string; code?: string };

/**
 * Constraints that carry a `context` with `summary` and `code` (see `TrimmedNonEmptyString`) become a 400 whose
 * `code` is the summary and whose `field_issues` name the field and the issue code, so the client can show a
 * localized message per field. A blank field reports `blank` only, never `tooLong` as well.
 */
function codedFieldIssues(errors: ValidationError[]) {
  const byField = new Map<string, string>();
  let summary: string | undefined;
  for (const error of errors) {
    for (const [type, raw] of Object.entries(error.contexts ?? {})) {
      const context = raw as CodedContext | undefined;
      if (!error.constraints?.[type] || !context?.code || !context.summary) {
        continue;
      }
      summary ??= context.summary;
      const isBlank = type === 'isNotEmpty';
      if (isBlank || !byField.has(error.property)) {
        byField.set(error.property, context.code);
      }
    }
  }
  if (!summary) return null;
  return {
    summary,
    issues: [...byField].map(([field, code]) => ({ field, code })),
  };
}

export function createGlobalValidationPipe(): ValidationPipe {
  const defaultFactory = new ValidationPipe(
    PIPE_OPTIONS,
  ).createExceptionFactory();
  return new ValidationPipe({
    ...PIPE_OPTIONS,
    exceptionFactory: (errors) => {
      const coded = codedFieldIssues(errors);
      const fallback = defaultFactory(errors) as BadRequestException;
      if (!coded) return fallback;
      return new BadRequestException({
        code: coded.summary,
        message: (fallback.getResponse() as { message?: unknown }).message,
        field_issues: coded.issues,
      });
    },
  });
}

export function createGlobalValidationPipes(): PipeTransform[] {
  return [new StandardSchemaValidationPipe(), createGlobalValidationPipe()];
}
