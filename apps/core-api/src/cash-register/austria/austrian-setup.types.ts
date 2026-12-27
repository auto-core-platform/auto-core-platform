/**
 * What ACP needs from the Austrian signing provider to set up and end a register (AUT-4498).
 * Every `ensure` and `decommission` call is safe to repeat: ACP chooses the ids and stores them first.
 */
export const AUSTRIAN_SETUP_PROVIDER = Symbol('AUSTRIAN_SETUP_PROVIDER');

export type AtAccountCredentials = { apiKey: string; apiSecret: string };

export type FinanzOnlineUser = {
  participantId: string;
  userId: string;
  pin: string;
};

export type AtSellerIdentity = {
  legalEntityId: string;
  name: string;
  vatId: string | null;
  taxNumber: string | null;
  street: string | null;
  zip: string | null;
  city: string | null;
};

export type AtEnv = 'TEST' | 'LIVE';

export type AtRegisterInfo = { serialNumber: string; env: AtEnv };

export type AtProviderReceipt = {
  id: string;
  number: string;
  type:
    | 'INITIALIZATION'
    | 'MONTHLY_CLOSE'
    | 'YEARLY_CLOSE'
    | 'DECOMMISSION'
    | 'SIGNATURE_CREATION_UNIT_FAULT_CLEARANCE';
  signedAt: Date;
  /** Result of the FinanzOnline check of this receipt. */
  check: 'PENDING' | 'OK' | 'FAILED';
  answer: Record<string, unknown>;
};

export interface AustrianSetupProvider {
  /** One managed organization per legal entity; returns its own API key. */
  ensureOrganization(
    seller: AtSellerIdentity,
  ): Promise<{ organizationId: string; credentials: AtAccountCredentials }>;
  authenticateFinanzOnline(
    credentials: AtAccountCredentials,
    user: FinanzOnlineUser,
  ): Promise<void>;
  /** Creates the signature unit if missing and sets it to INITIALIZED. */
  ensureSignatureUnit(
    credentials: AtAccountCredentials,
    unitId: string,
    seller: AtSellerIdentity,
  ): Promise<void>;
  /** Creates the register if missing, registers and initializes it. */
  ensureRegister(
    credentials: AtAccountCredentials,
    registerId: string,
    description: string,
  ): Promise<AtRegisterInfo>;
  /** The receipts the provider created itself. */
  listProviderReceipts(
    credentials: AtAccountCredentials,
    registerId: string,
  ): Promise<AtProviderReceipt[]>;
  /**
   * Ends the register unless it already ended. `null` when the provider does not know it,
   * else what the provider knows about it.
   */
  decommissionRegister(
    credentials: AtAccountCredentials,
    registerId: string,
  ): Promise<Partial<AtRegisterInfo> | null>;
  /** The data log (DEP) of the register as JSON text; without a period the complete log. */
  exportDataLog(
    credentials: AtAccountCredentials,
    registerId: string,
    period?: { from: Date; to: Date },
  ): Promise<string>;
  /** Every receipt of the register as the provider stores it, with its line texts. */
  listAllReceipts(
    credentials: AtAccountCredentials,
    registerId: string,
  ): Promise<Record<string, unknown>[]>;
  /**
   * Signs a receipt with 0.00, which makes the provider create the closes of earlier periods.
   * The same id and month never make a second receipt.
   */
  signZeroReceipt(
    credentials: AtAccountCredentials,
    registerId: string,
    receiptId: string,
    month: string,
  ): Promise<void>;
  /**
   * Signs a receipt under the id ACP chose (AUT-4499). Sending the same id and body again never
   * makes a second receipt. Gives the provider's answer as it is.
   */
  signReceipt(
    credentials: AtAccountCredentials,
    registerId: string,
    receiptId: string,
    body: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  /** `null` when the provider does not know the receipt. */
  retrieveReceipt(
    credentials: AtAccountCredentials,
    registerId: string,
    receiptId: string,
  ): Promise<Record<string, unknown> | null>;
  /** OUTAGE reports the outage to FinanzOnline; INITIALIZED ends it. */
  setRegisterState(
    credentials: AtAccountCredentials,
    registerId: string,
    state: 'OUTAGE' | 'INITIALIZED',
  ): Promise<void>;
}

/**
 * A provider call failed. Carries no request, response or provider message:
 * those can repeat access data.
 */
export class AtProviderError extends Error {
  constructor(
    readonly kind: 'not_configured' | 'unavailable' | 'rejected',
    readonly step: keyof AustrianSetupProvider,
    readonly status?: number,
  ) {
    super(`Austrian provider step ${step} failed: ${kind}`);
    this.name = 'AtProviderError';
  }
}
