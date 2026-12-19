import { createHash } from 'node:crypto';
import type {
  SignatureRequestChannel,
  SignatureRequestStatus,
} from '@prisma/client';
import type {
  SignatureFolderObservation,
  SignatureFolderStatus,
} from './signature-provider.port.js';

const TERMINAL_SIGNATURE_STATUSES: readonly SignatureRequestStatus[] = [
  'SIGNED',
  'EXPIRED',
  'CANCELLED',
  'FAILED',
];

export function isTerminalSignatureStatus(
  status: SignatureRequestStatus,
): boolean {
  return TERMINAL_SIGNATURE_STATUSES.includes(status);
}

/** autosign's numeric `SignatureFolderStatus` (docs P4), stored in `external_status`. */
export const EXTERNAL_STATUS_CODE: Record<SignatureFolderStatus, number> = {
  PENDING: 0,
  SIGNED: 1,
  EXPIRED: 2,
  PARTIALLY_SIGNED: 3,
};

/** The folder id is the request UUID in canonical lower case, no prefix (ADR-0049 §3.1). */
export function canonicalFolderId(requestId: string): string {
  return requestId.toLowerCase();
}

/**
 * SHA-256 of `(folder id, version id, status, sorted signing details)`. Equal snapshots give equal keys, so a
 * repeated poll of an unchanged folder is recognised after its first application (ADR-0049 §5.2 step 2).
 */
export function observationKey(
  observation: SignatureFolderObservation,
): string {
  const details = observation.signingDetails
    .map((d) => `${d.signatoryPartyId ?? ''}@${d.clientTime ?? ''}`)
    .sort();
  const canonical = JSON.stringify([
    observation.folderId.toLowerCase(),
    observation.version?.id ?? '',
    observation.status,
    details,
  ]);
  return createHash('sha256').update(canonical).digest('hex');
}

export type TrustedSignedAt = {
  signedAt: Date;
  /** The raw device time, kept for display and evidence only. */
  clientTime: Date | null;
  /** True when the device time was outside `[sent_at, signed_observed_at]` and has been clamped. */
  clamped: boolean;
};

function parseTime(value: string | null | undefined): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * The trusted signing time (ADR-0049 §5.3). Tablet: the dealer's own device clock, clamped to
 * `[sent_at, signed_observed_at]`. Link channels run in the customer's browser, so the client time never decides:
 * the server's observation time does.
 */
export function trustedSignedAt(input: {
  channel: SignatureRequestChannel;
  rawClientTime: string | null | undefined;
  sentAt: Date | null;
  observedAt: Date;
}): TrustedSignedAt {
  const clientTime = parseTime(input.rawClientTime);
  if (input.channel !== 'TABLET' || !clientTime) {
    return { signedAt: input.observedAt, clientTime, clamped: false };
  }
  const lower = input.sentAt ?? clientTime;
  const upper = input.observedAt;
  const clampedTime = Math.min(
    Math.max(clientTime.getTime(), lower.getTime()),
    upper.getTime(),
  );
  return {
    signedAt: new Date(clampedTime),
    clientTime,
    clamped: clampedTime !== clientTime.getTime(),
  };
}

/** Backoff 30 s → 10 min (ADR-0049 §5.5), doubling per attempt. */
const DISPATCH_BACKOFF_START_SECONDS = 30;
const DISPATCH_BACKOFF_MAX_SECONDS = 600;
const DISPATCH_MAX_ATTEMPTS = 8;
const DISPATCH_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function dispatchBackoffSeconds(attempts: number): number {
  const exponent = Math.max(0, attempts - 1);
  return Math.min(
    DISPATCH_BACKOFF_MAX_SECONDS,
    DISPATCH_BACKOFF_START_SECONDS * 2 ** exponent,
  );
}

/** After 24 h or 8 attempts a request that still cannot be dispatched becomes FAILED. */
export function dispatchExhausted(input: {
  attempts: number;
  createdAt: Date;
  now: Date;
}): boolean {
  return (
    input.attempts >= DISPATCH_MAX_ATTEMPTS ||
    input.now.getTime() - input.createdAt.getTime() >= DISPATCH_MAX_AGE_MS
  );
}

/** Evidence limits (ADR-0049 §7.1). */
export const SIGNED_PDF_MAX_BYTES = 25 * 1024 * 1024;
export const SYNC_MAX_FOLDERS_PER_CONNECTION = 50;
