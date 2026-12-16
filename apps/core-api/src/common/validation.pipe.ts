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

type CodedContext = {
  summary?: string;
  code?: string;
  params?: Record<string, number | string>;
};

type CodedIssues = {
  summary: string;
  params?: Record<string, number | string>;
  issues: { field: string; code: string }[];
  line?: string;
};

type CollectState = {
  byField: Map<string, string>;
  summary?: string;
  params?: Record<string, number | string>;
  line?: string;
};

function codedContext(
  error: ValidationError,
  type: string,
): (Required<Pick<CodedContext, 'code' | 'summary'>> & CodedContext) | null {
  const context = error.contexts?.[type] as CodedContext | undefined;
  if (!error.constraints?.[type] || !context?.code || !context.summary) {
    return null;
  }
  return {
    code: context.code,
    summary: context.summary,
    params: context.params,
  };
}

/** 1-based position of the first array element on the path (`items.0.quantity` -> "1"). */
function lineOf(path: string[]): string | undefined {
  const index = path.find((segment) => /^\d+$/.test(segment));
  return index === undefined ? undefined : String(Number(index) + 1);
}

function collectCodedIssues(
  errors: ValidationError[],
  path: string[],
  state: CollectState,
): void {
  for (const error of errors) {
    const here = [...path, error.property];
    const field = here.join('.');
    for (const type of Object.keys(error.contexts ?? {})) {
      const context = codedContext(error, type);
      if (!context) continue;
      if (!state.summary) {
        state.summary = context.summary;
        state.params = context.params;
      }
      state.line ??= lineOf(here);
      if (type === 'isNotEmpty' || !state.byField.has(field)) {
        state.byField.set(field, context.code);
      }
    }
    collectCodedIssues(error.children ?? [], here, state);
  }
}

/**
 * Constraints that carry a `context` with `summary` and `code` (see `TrimmedNonEmptyString`) become a 400 whose
 * `code` is the summary and whose `field_issues` name the field (dotted path for nested items) and the issue code,
 * so the client can show a localized message per field. A blank field reports `blank` only, never `tooLong` as
 * well. Issues inside an array carry the 1-based position as `line`.
 */
function codedFieldIssues(errors: ValidationError[]): CodedIssues | null {
  const state: CollectState = { byField: new Map() };
  collectCodedIssues(errors, [], state);
  if (!state.summary) return null;
  return {
    summary: state.summary,
    params: state.params,
    issues: [...state.byField].map(([field, code]) => ({ field, code })),
    line: state.line,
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
        ...coded.params,
        field_issues: coded.issues,
        ...(coded.line ? { line: coded.line } : {}),
      });
    },
  });
}

export function createGlobalValidationPipes(): PipeTransform[] {
  return [new StandardSchemaValidationPipe(), createGlobalValidationPipe()];
}
