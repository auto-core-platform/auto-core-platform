// Customer name and gross total read from the frozen document snapshot, for the
// readiness list. Read defensively: a blocked document may carry an old or
// incomplete snapshot.
export type AccountingExportDocumentFacts = {
  partyName: string | null;
  grossTotal: string | null;
};

const MONEY_PATTERN = /^-?\d+(\.\d+)?$/;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function readSnapshotDocumentFacts(
  snapshot: unknown,
  sign: 1 | -1,
): AccountingExportDocumentFacts {
  const root = asRecord(snapshot);
  const customer = asRecord(root?.customer);
  const person = [
    nonEmptyString(customer?.first_name),
    nonEmptyString(customer?.last_name),
  ]
    .filter(Boolean)
    .join(' ');
  const gross = root?.total_gross;
  const grossText =
    typeof gross === 'string' && MONEY_PATTERN.test(gross) ? gross : null;

  return {
    partyName: nonEmptyString(customer?.company_name) ?? (person || null),
    grossTotal:
      grossText === null
        ? null
        : sign === -1 && !grossText.startsWith('-')
          ? `-${grossText}`
          : grossText,
  };
}
