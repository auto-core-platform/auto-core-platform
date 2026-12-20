/**
 * Provider-neutral port for electronic signature providers (ADR-0049 §1). The adapter is stateless and holds no
 * business rules: it translates calls and maps provider failures to `SignatureProviderError`.
 */
export const SIGNATURE_PROVIDER = Symbol('SIGNATURE_PROVIDER');

export const SIGNATURE_PROVIDER_ERROR_TYPES = [
  'CLIENT_UNKNOWN',
  'PROVIDER_REJECTED',
  'DOCUMENT_TOO_LARGE',
  'EXTERNAL_LINKS_DISABLED',
  'PROVIDER_EMAIL_FAILED',
  'ALREADY_SIGNED',
  'CONCURRENT_MODIFICATION',
  'INVALID_ACKNOWLEDGEMENT_STATE',
  'NOT_FOUND',
  'UNAUTHORIZED',
  'PROVIDER_UNAVAILABLE',
  'TARGET_BLOCKED',
  'INVALID_RESPONSE',
] as const;
export type SignatureProviderErrorType =
  (typeof SIGNATURE_PROVIDER_ERROR_TYPES)[number];

/**
 * Carries only the error type, the provider's numeric code (or `HTTP_<status>`) and the HTTP status. The
 * provider's free-text message is never copied here, so it cannot reach logs, Sentry or the database.
 */
export class SignatureProviderError extends Error {
  constructor(
    readonly type: SignatureProviderErrorType,
    readonly providerCode: string | null,
    readonly httpStatus: number | null,
  ) {
    super(`Signature provider error: ${type}`);
    this.name = 'SignatureProviderError';
  }

  /** Worth another attempt with backoff (5xx, timeout, network); every other type is a decision for the caller. */
  get retryable(): boolean {
    return this.type === 'PROVIDER_UNAVAILABLE';
  }
}

/** Where and as whom to call. Resolved and decrypted by the caller per call; the adapter keeps no state. */
export type SignatureProviderConnection = {
  baseUrl: string;
  userId: string;
  apiKey: string;
};

export type SignatureFormField = {
  key: string;
  value: string;
  readonly?: boolean;
};

export type SignatureFolderInput = {
  /** Provider folder id: the signature request's canonical lower-case UUID. */
  folderId: string;
  referenceId: string;
  name: string;
  /** Display-only calendar date, `yyyy-MM-dd`. */
  date?: string;
  initiator: { name: string; address?: string };
  signatoryParties: {
    id: string;
    name?: string;
    email?: string;
    role?: string;
    signee?: { name?: string; email?: string };
  }[];
  documents: {
    id: string;
    name: string;
    /** Raw PDF bytes; the adapter base64-encodes them. */
    file: Buffer;
    formFields?: SignatureFormField[];
    documentType?: { value: string; displayValue?: string };
  }[];
  signingLocation?: string;
  attributes?: {
    key: string;
    displayKey?: string;
    value: string;
    displayValue?: string;
  }[];
};

export type CreatedSignatureFolder = {
  versionId: string;
  signingExternalUrl?: string;
};

export type SignatureClient = {
  id: string;
  name: string;
  active: boolean;
  type: 'CLIENT' | 'GROUP';
};

export type SignatureFolderStatus =
  'PENDING' | 'SIGNED' | 'EXPIRED' | 'PARTIALLY_SIGNED';

export type SignatureFolderVersion = {
  id: string;
  number: number;
  time: string;
};

export type SignatureSigningDetail = {
  signatoryPartyId: string | null;
  clientId: string | null;
  clientTime: string | null;
  clientTimeZoneId: string | null;
  signee: string | null;
  signatoryParty: string | null;
  signingLocation: string | null;
  email: string | null;
  emailConfirmation: boolean | null;
};

export type AcknowledgementOutcome =
  'SUCCESS' | 'RECOVERABLE_ERROR' | 'ERROR' | 'IGNORED';

export type SignatureFolderObservation = {
  folderId: string;
  referenceId: string | null;
  status: SignatureFolderStatus;
  version: SignatureFolderVersion | null;
  versions: SignatureFolderVersion[];
  signingDetails: SignatureSigningDetail[];
  /** All form fields of the signed document(s), as returned by the provider. */
  formFields: { key: string; value: string | null }[];
  acknowledgement: AcknowledgementOutcome | null;
  actionType: string | null;
};

export interface SignatureProviderPort {
  /** Creates the folder for a remote signing link (`PUT /api/signature-folders/{id}`). */
  createRequest(
    connection: SignatureProviderConnection,
    folder: SignatureFolderInput,
  ): Promise<CreatedSignatureFolder>;
  /** Creates the folder and opens it on a tablet. The provider answers without a body: read the version via `fetchStatus`. */
  pushToClient(
    connection: SignatureProviderConnection,
    clientId: string,
    folder: SignatureFolderInput,
  ): Promise<void>;
  listClients(
    connection: SignatureProviderConnection,
  ): Promise<SignatureClient[]>;
  fetchStatus(
    connection: SignatureProviderConnection,
    folderId: string,
  ): Promise<SignatureFolderObservation>;
  listPendingAcknowledgement(
    connection: SignatureProviderConnection,
  ): Promise<SignatureFolderObservation[]>;
  /** Signed PDF bytes; pass `versionId` to fetch exactly the version ACP pinned. */
  downloadSignedDocument(
    connection: SignatureProviderConnection,
    folderId: string,
    versionId?: string,
  ): Promise<Buffer>;
  acknowledge(
    connection: SignatureProviderConnection,
    folderId: string,
    outcome: AcknowledgementOutcome,
    message?: string,
  ): Promise<void>;
}
