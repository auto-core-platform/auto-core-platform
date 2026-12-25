import type { EInvoiceIssuanceService } from './e-invoice-issuance.service.js';

/** Issues ordinarily: no e-invoice preflight (the preflight has its own tests). */
export const ordinaryEInvoiceIssuance = () =>
  ({
    draftCandidate: () => async () => null,
    run: <T>(_prepare: unknown, commit: (preflight: null) => Promise<T>) =>
      commit(null),
  }) as unknown as EInvoiceIssuanceService;
