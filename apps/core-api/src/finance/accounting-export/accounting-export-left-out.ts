import type { AccountingExportBlocker } from './accounting-export.types.js';

const PROFILE_LIMIT_CODES: ReadonlySet<AccountingExportBlocker['code']> =
  new Set(['PURCHASE_PROFILE_UNSUPPORTED', 'PURCHASE_TAX_RATE_UNSUPPORTED']);

/**
 * Bills the profile cannot carry stay visible in the readiness but must not
 * block the run: nobody can fix a posted bill, so they are left out of the
 * export (and its manifest) and sales documents stay exportable (AUT-2430).
 */
export function isLeftOutOfExport(candidate: {
  blockers: readonly AccountingExportBlocker[];
}): boolean {
  return candidate.blockers.some((entry) =>
    PROFILE_LIMIT_CODES.has(entry.code),
  );
}
