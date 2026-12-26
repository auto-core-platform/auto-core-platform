/**
 * What ACP needs from a cloud TSE (AUT-4492, ADR-0057). Another certified provider can replace
 * fiskaly behind this port.
 *
 * ACP chooses every id (TSS, client, transaction, export) and stores it before the first call,
 * so a lost answer is answered by reading or repeating with the same id.
 */
export const GERMAN_TSE_PROVIDER = Symbol('GERMAN_TSE_PROVIDER');

export type TseEnv = 'TEST' | 'LIVE';

/** The provider account of a register. The keys are resolved on the server from `secretRef`. */
export type TseRegisterRef = {
  tenantId: string;
  secretRef: string | null;
  env: TseEnv;
  tssId: string;
  clientId: string;
};

export type TseSetup = {
  /** Printed on receipts; at most 70 characters, no "/" or "_". */
  serialNumber: string;
  /** Stored by the caller as a secret before the call; never logged. */
  adminPin: string;
  /** The PUK the caller stored from an earlier attempt. */
  adminPuk?: string;
  /**
   * The provider shows the PUK only once, when the TSS is created. The setup goes on only after
   * the caller has stored it as a secret.
   */
  keepAdminPuk: (adminPuk: string) => Promise<void>;
};

export type TseAmounts = {
  /** Gross amounts as decimal strings with two decimals, for example "119.00". */
  perVatRate: {
    vatRate:
      'NORMAL' | 'REDUCED_1' | 'SPECIAL_RATE_1' | 'SPECIAL_RATE_2' | 'NULL';
    amount: string;
  }[];
  perPaymentType: { paymentType: 'CASH' | 'NON_CASH'; amount: string }[];
};

export type TseTransaction = {
  id: string;
  state: 'ACTIVE' | 'FINISHED' | 'CANCELLED';
  env: TseEnv;
  number: number;
  startedAt: Date;
  endedAt: Date | null;
  clientSerialNumber: string;
  tssSerialNumber: string;
  signature: {
    value: string;
    counter: string;
    algorithm: string;
    publicKey: string;
  };
  timestampFormat: string | null;
  qrCodeData: string | null;
};

export type TseExport = {
  id: string;
  state: 'PENDING' | 'WORKING' | 'COMPLETED' | 'CANCELLED' | 'ERROR';
  /** Provider error name when the export failed. */
  exception: string | null;
  /** The TAR file, once the export is completed. */
  file: Buffer | null;
};

export type TsePeriod = { from?: Date; to?: Date };

/** The TSS as the tax office wants it named (§ 146a (4) AO). */
export type TseUnitInfo = {
  serialNumber: string | null;
  certificationId: string | null;
};

export interface GermanTseProvider {
  /** Creates and initializes the TSS and registers the client; safe to repeat. */
  setUp(register: TseRegisterRef, setup: TseSetup): Promise<void>;
  readUnit(register: TseRegisterRef): Promise<TseUnitInfo>;
  /** Ends the client; safe to repeat, also when it never existed. */
  deregisterClient(register: TseRegisterRef, adminPin: string): Promise<void>;
  /** Ends the TSS for good; safe to repeat. Its export must be stored before. */
  disableUnit(register: TseRegisterRef, adminPin: string): Promise<void>;
  startTransaction(
    register: TseRegisterRef,
    transactionId: string,
  ): Promise<TseTransaction>;
  finishTransaction(
    register: TseRegisterRef,
    transactionId: string,
    amounts: TseAmounts,
  ): Promise<TseTransaction>;
  cancelTransaction(
    register: TseRegisterRef,
    transactionId: string,
  ): Promise<TseTransaction>;
  /** `null` when the provider does not know the transaction. */
  readTransaction(
    register: TseRegisterRef,
    transactionId: string,
  ): Promise<TseTransaction | null>;
  requestExport(
    register: TseRegisterRef,
    exportId: string,
    period?: TsePeriod,
  ): Promise<void>;
  fetchExport(register: TseRegisterRef, exportId: string): Promise<TseExport>;
}

export type TseFailure =
  /** Switched off, or no keys for this register. Nothing was sent. */
  | 'not_configured'
  /** No usable answer; the step can be repeated or read by id. */
  | 'unavailable'
  /** The provider refused the request. */
  | 'rejected'
  /** Keys or answer belong to the other environment than the register. */
  | 'environment_mismatch'
  /** The TSS exists, but its PUK was never stored: set up a new TSS id. */
  | 'admin_puk_missing';

/**
 * A provider call failed. Carries no request, response or provider message:
 * those can repeat access data. `providerCode` is only the provider's `E_...` name.
 */
export class TseProviderError extends Error {
  constructor(
    readonly kind: TseFailure,
    readonly step: keyof GermanTseProvider | 'authenticate',
    readonly status?: number,
    readonly providerCode?: string,
  ) {
    super(`TSE step ${step} failed: ${kind}`);
    this.name = 'TseProviderError';
  }
}
