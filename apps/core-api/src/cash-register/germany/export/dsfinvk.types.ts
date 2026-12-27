import type { TseEnv } from '../german-tse.types.js';

/**
 * What ACP needs from a DSFinV-K service (AUT-4495). ACP chooses every id (closing, export) and
 * stores it before the call, so a lost answer is answered by reading or repeating with the same id.
 */
export const GERMAN_DSFINVK_PROVIDER = Symbol('GERMAN_DSFINVK_PROVIDER');

/** The provider organization: one key pair per company and environment. */
export type DsfinvkRef = {
  tenantId: string;
  secretRef: string | null;
  env: TseEnv;
};

/** `pending` is still checked by the provider; only `completed` closings are in an export. */
export type DsfinvkState = 'pending' | 'completed' | 'error';

export type DsfinvkClosingStatus = {
  state: DsfinvkState;
  /** The provider's reason for `error`. */
  reason: string | null;
};

export type DsfinvkExportStatus = DsfinvkClosingStatus & {
  /** The export file, once it is completed. */
  file: Buffer | null;
};

export interface GermanDsfinvkProvider {
  /** Registers the register with its TSS as master data; does nothing when already known. */
  ensureCashRegister(
    ref: DsfinvkRef,
    clientId: string,
    tssId: string,
  ): Promise<void>;
  putClosing(ref: DsfinvkRef, closingId: string, body: object): Promise<void>;
  /** `null` when the provider does not know the closing. */
  readClosing(
    ref: DsfinvkRef,
    closingId: string,
  ): Promise<DsfinvkClosingStatus | null>;
  /** Safe to repeat with the same export id. */
  requestExport(
    ref: DsfinvkRef,
    exportId: string,
    period: { from: string; to: string },
  ): Promise<void>;
  /** `null` when the provider does not know the export. */
  fetchExport(
    ref: DsfinvkRef,
    exportId: string,
  ): Promise<DsfinvkExportStatus | null>;
}

export class DsfinvkError extends Error {
  constructor(
    readonly kind: 'not_configured' | 'unavailable' | 'rejected',
    /** The provider's validation message on a rejected request; it holds no access data. */
    readonly reason: string | null = null,
  ) {
    super(`DSFinV-K step failed: ${kind}`);
    this.name = 'DsfinvkError';
  }
}
