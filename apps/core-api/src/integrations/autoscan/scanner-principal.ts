/** What the request log records about the request, filled while the request is handled. Never a body. */
export type ScannerRequestLogContext = {
  operation: string | null;
  installationRowId: string | null;
  userLinkId: string | null;
  siteId: string | null;
  /** Stable refusal code of a type-3 error, set before it is thrown. */
  reason: string | null;
};

/** Verified state of one scanner integration for the current request (ADR-0044 section 2). Never holds a secret. */
export type ScannerPrincipal = {
  integrationId: string;
  tenantId: string;
  enabledModules: readonly string[];
  anonymousReads: boolean;
  requestBudgetPerMinute: number;
  startedAt: number;
  log: ScannerRequestLogContext;
};

export function createLogContext(): ScannerRequestLogContext {
  return {
    operation: null,
    installationRowId: null,
    userLinkId: null,
    siteId: null,
    reason: null,
  };
}
