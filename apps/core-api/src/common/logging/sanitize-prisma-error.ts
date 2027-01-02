const SAFE_PRISMA_META_KEYS = new Set([
  'target',
  'modelName',
  'field_name',
  'constraint',
]);

const PRISMA_INVOCATION_PATTERN = /Invalid `([^`\n]+)` invocation[\s\S]*/g;

/** Keeps only structural Prisma meta fields and drops raw driver errors / values (S31). */
export function sanitizePrismaMeta(
  meta: Record<string, unknown> | undefined,
): Record<string, unknown> {
  if (!meta) {
    return {};
  }
  const safe: Record<string, unknown> = {};
  for (const key of SAFE_PRISMA_META_KEYS) {
    if (key in meta && meta[key] !== undefined) {
      safe[key] = meta[key];
    }
  }
  return safe;
}

/** Strips multi-line Prisma query AST and argument dumps from error messages and stacks (S31). */
export function sanitizePrismaErrorMessage(text: string): string {
  return text.replace(
    PRISMA_INVOCATION_PATTERN,
    'Invalid `$1` invocation (arguments redacted)',
  );
}

/** Produces a Sentry-safe copy of a Prisma error preserving stack frames without query arguments (S31). */
export function sanitizePrismaErrorForSentry(error: Error): Error {
  const sanitized = new Error(sanitizePrismaErrorMessage(error.message));
  sanitized.name = error.name;
  if (error.stack) {
    const firstFrame = error.stack.indexOf('\n    at ');
    const frames = firstFrame >= 0 ? error.stack.slice(firstFrame) : '';
    sanitized.stack = `${sanitized.name}: ${sanitized.message}${frames}`;
  }
  return sanitized;
}
