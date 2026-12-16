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
  /** Own code when the value is missing (`undefined`/`null`) instead of wrong. */
  requiredCode?: string;
  params?: Record<string, number | string>;
};

export const VALIDATION_FAILED_CODE = 'VALIDATION_FAILED';

type FieldIssue = { field: string; code: string };

type CodedIssues = {
  summary: string;
  params?: Record<string, number | string>;
  issues: FieldIssue[];
  line?: string;
};

type CollectState = {
  byField: Map<string, FieldIssue>;
  summary?: string;
  params?: Record<string, number | string>;
  line?: string;
};

/**
 * Language-neutral issue codes for class-validator constraints without an own `context.code`. The client translates
 * them; the API never sends the English validator sentence (AUT-585, AUT-2477).
 */
const GENERIC_ISSUE_BY_CONSTRAINT: Readonly<Record<string, string>> = {
  isDefined: 'required',
  whitelistValidation: 'unknown_property',
  isEmail: 'invalid_email',
  isUuid: 'invalid_uuid',
  isIso8601: 'invalid_date',
  isDateString: 'invalid_date',
  isDate: 'invalid_date',
  isInt: 'invalid_number',
  isNumber: 'invalid_number',
  isNumberString: 'invalid_number',
  isDecimal: 'invalid_number',
  isPositive: 'too_small',
  isNegative: 'too_large',
  min: 'too_small',
  max: 'too_large',
  minLength: 'too_short',
  maxLength: 'too_long',
  length: 'invalid_length',
  isBoolean: 'invalid_boolean',
  isString: 'invalid_text',
  isEnum: 'invalid_option',
  isIn: 'invalid_option',
  matches: 'invalid_format',
  isArray: 'invalid_list',
  arrayMinSize: 'too_few_items',
  arrayMaxSize: 'too_many_items',
  arrayUnique: 'duplicate_items',
  isObject: 'invalid_object',
  nestedValidation: 'invalid_list',
  isPhoneNumber: 'invalid_phone',
};

const TYPE_CONSTRAINTS = new Set([
  'isString',
  'isNumber',
  'isInt',
  'isBoolean',
  'isEnum',
  'isIn',
  'isUuid',
  'isEmail',
  'isIso8601',
  'isDateString',
  'isDate',
  'isArray',
  'isObject',
]);

function isMissing(value: unknown): boolean {
  return value === undefined || value === null;
}

/** A missing value reports `required` only and a blank one `blank` only; range and type checks on top would mislead. */
function genericIssue(error: ValidationError): string | null {
  const types = Object.keys(error.constraints ?? {});
  if (types.length === 0) return null;
  if (types.includes('whitelistValidation')) return 'unknown_property';
  if (isMissing(error.value)) return 'required';
  if (types.includes('isNotEmpty')) return 'blank';
  // A wrong type explains the failure better than the range checks that fail with it.
  const type = types.find((t) => TYPE_CONSTRAINTS.has(t)) ?? types[0];
  return GENERIC_ISSUE_BY_CONSTRAINT[type] ?? 'invalid';
}

function codedContext(
  error: ValidationError,
  type: string,
): {
  code: string;
  summary: string;
  params?: Record<string, number | string>;
} | null {
  const context = error.contexts?.[type] as CodedContext | undefined;
  if (!error.constraints?.[type] || !context?.code || !context.summary) {
    return null;
  }
  const code =
    isMissing(error.value) && context.requiredCode
      ? context.requiredCode
      : context.code;
  const own = code === context.code;
  return {
    code,
    summary: own ? context.summary : code,
    params: own ? context.params : undefined,
  };
}

/** 1-based position of the first array element on the path (`items.0.quantity` -> "1"). */
function lineOf(path: string[]): string | undefined {
  const index = path.find((segment) => /^\d+$/.test(segment));
  return index === undefined ? undefined : String(Number(index) + 1);
}

function issueOf(field: string, code: string): FieldIssue {
  return { field, code };
}

/** Records the issues that carry an own code; returns whether the field had one. */
function collectCoded(
  error: ValidationError,
  here: string[],
  state: CollectState,
): boolean {
  const field = here.join('.');
  let found = false;
  for (const type of Object.keys(error.contexts ?? {})) {
    const context = codedContext(error, type);
    if (!context) continue;
    found = true;
    if (!state.summary) {
      state.summary = context.summary;
      state.params = context.params;
    }
    state.line ??= lineOf(here);
    if (type === 'isNotEmpty' || !state.byField.has(field)) {
      state.byField.set(field, issueOf(field, context.code));
    }
  }
  return found;
}

function collectIssues(
  errors: ValidationError[],
  path: string[],
  state: CollectState,
): void {
  for (const error of errors) {
    const here = [...path, error.property];
    const field = here.join('.');
    const generic = collectCoded(error, here, state)
      ? null
      : genericIssue(error);
    if (generic && !state.byField.has(field)) {
      state.byField.set(field, issueOf(field, generic));
    }
    collectIssues(error.children ?? [], here, state);
  }
}

/**
 * Every failed constraint becomes a `field_issues` entry (dotted path for nested items) with a language-neutral code,
 * one per field. Constraints that carry a `context` with `summary` and `code` (see `TrimmedNonEmptyString`) set the
 * response `code` to their summary; otherwise it is `VALIDATION_FAILED`. A missing value reports `required` only, a
 * blank field `blank` only, never `tooLong` as well. Issues inside an array carry the 1-based position as `line`.
 */
function fieldIssuesOf(errors: ValidationError[]): CodedIssues {
  const state: CollectState = { byField: new Map() };
  collectIssues(errors, [], state);
  return {
    summary: state.summary ?? VALIDATION_FAILED_CODE,
    params: state.params,
    issues: [...state.byField.values()],
    line: state.line,
  };
}

/** Turns class-validator errors into the coded 400 with `field_issues` (shared by every ValidationPipe). */
export function validationExceptionFactory(
  errors: ValidationError[],
): BadRequestException {
  const result = fieldIssuesOf(errors);
  return new BadRequestException({
    code: result.summary,
    message: 'Validation failed',
    ...result.params,
    field_issues: result.issues,
    ...(result.line ? { line: result.line } : {}),
  });
}

export function createGlobalValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    ...PIPE_OPTIONS,
    exceptionFactory: validationExceptionFactory,
  });
}

export function createGlobalValidationPipes(): PipeTransform[] {
  return [new StandardSchemaValidationPipe(), createGlobalValidationPipe()];
}
