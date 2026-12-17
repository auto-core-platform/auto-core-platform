import { ZodError } from 'zod';

const MAX_FIELDS = 5;

function fieldOf(path: ReadonlyArray<PropertyKey>): string {
  return path.map(String).join('.') || 'input';
}

/**
 * Short, generic text for an invalid tool input: field names only, never the entered values, no schema JSON or
 * paths of the server (AUT-2574). A range issue on `from` or `to` reads as an invalid period.
 */
export function describeInvalidMcpInput(error: ZodError): string {
  const range = error.issues.find(
    (issue) =>
      issue.code === 'custom' &&
      (issue.path[0] === 'from' || issue.path[0] === 'to'),
  );
  if (range) {
    return 'Ungültiger Zeitraum: Feld „from“ liegt nach „to“ oder der Zeitraum ist zu lang';
  }
  const fields = [
    ...new Set(error.issues.map((issue) => fieldOf(issue.path))),
  ].slice(0, MAX_FIELDS);
  return `Ungültige Eingabe: ${fields.map((field) => `Feld „${field}“`).join(', ')}`;
}

/** Runs a tool call; a schema failure inside it surfaces as the short generic text instead of the raw issue JSON. */
export async function withShortInvalidInputMessage<T>(
  call: () => Promise<T>,
): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof ZodError) {
      throw new Error(describeInvalidMcpInput(error), { cause: error });
    }
    throw error;
  }
}
