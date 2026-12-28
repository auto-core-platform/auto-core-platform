import { Injectable } from '@nestjs/common';
import type {
  Prisma,
  SignatureRequest,
  SignatureRequestChannel,
  SignatureRequestKind,
} from '@prisma/client';
import type { SignatureFolderInput } from './signature-provider.port.js';
import type { SignatureCancelReason } from './signature-request.service.js';

/** The document ACP sends for one request, without the folder id (the core derives that from the request). */
export type SignatureDocumentPayload = Omit<SignatureFolderInput, 'folderId'>;

export type SignatureDocumentBuild =
  | { state: 'READY'; payload: SignatureDocumentPayload }
  /** The document does not exist yet (e.g. the estimate PDF is still rendering): try again later. */
  | { state: 'NOT_READY' }
  /** The document can never be built: the request fails with this stable code. */
  | { state: 'FAILED'; errorCode: string };

/** What the core hands to a handler once a signature is complete. No clear-text signing URL, no raw PDF bytes. */
export type SignatureEvidence = {
  signedAt: Date;
  signedObservedAt: Date;
  signingClientTime: Date | null;
  signeeName: string | null;
  signeeEmail: string | null;
  signedPdf: {
    bucket: string;
    key: string;
    generation: string;
    sha256: string;
  };
  evidence: { key: string; sha256: string };
  formFields: { key: string; value: string | null }[];
};

/**
 * What a handler did with a completed signature. `APPLIED` is the normal case. `LATE`: the signature is stored but
 * has no domain effect (e.g. made after the estimate's validity). `CANCEL`: another path decided the subject first,
 * so the request ends `CANCELLED` with this reason and the late-signature marker (ADR-0049 §5.3).
 */
export type SignatureApplyResult =
  | { outcome: 'APPLIED' }
  | { outcome: 'LATE' }
  | { outcome: 'CANCEL'; reason: SignatureCancelReason };

/** What a handler decides about a still-open request after its folder was refreshed. */
export type SignatureRefreshDecision =
  { action: 'KEEP' } | { action: 'CANCEL'; reason: SignatureCancelReason };

/**
 * One handler per request kind (ADR-0049 §1, §5.3). The core never imports estimate or consent services: a
 * handler builds the outbound document and applies a completed signature to its domain inside the core's
 * transaction.
 */
export interface SignatureSubjectHandler {
  readonly kind: SignatureRequestKind;
  buildDocument(request: SignatureRequest): Promise<SignatureDocumentBuild>;
  /**
   * Optional veto of a new request, in the transaction that would create it (first send, resend, retry). Throw to
   * refuse; the whole transaction rolls back.
   */
  assertMayCreate?(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      workshopEstimateVersionId?: string;
      channel: SignatureRequestChannel;
    },
  ): Promise<void>;
  /**
   * Runs in the core's transaction before the request leaves its open status, so a handler can refuse to apply.
   * Returning nothing means `APPLIED`.
   */
  applySigned(
    tx: Prisma.TransactionClient,
    request: SignatureRequest,
    evidence: SignatureEvidence,
  ): Promise<SignatureApplyResult | void>;
  /**
   * The signing link email of a `LINK_EMAIL` request (first send and reminders), written to the outbox inside the
   * caller's transaction. Returns the outbox row id, or null when nothing was queued (e.g. a blocked contact).
   */
  queueSigningLink?(
    tx: Prisma.TransactionClient,
    request: SignatureRequest,
    input: { signingUrl: string; reminder: boolean; now: Date },
  ): Promise<string | null>;
  /**
   * Optional hook after a single-folder refresh (reconcile job, "Status aktualisieren", ADR-0049 §5.4). It runs only
   * for a request that is still open after the refresh applied what autosign reports, so a signature made in time
   * always wins. Return `CANCEL` to cancel the request in ACP (e.g. `ESTIMATE_EXPIRED` for a version past `valid_until`).
   */
  afterRefresh?(
    request: SignatureRequest,
    now: Date,
  ): Promise<SignatureRefreshDecision>;
}

@Injectable()
export class SignatureSubjectHandlerRegistry {
  private readonly handlers = new Map<
    SignatureRequestKind,
    SignatureSubjectHandler
  >();

  register(handler: SignatureSubjectHandler): void {
    if (this.handlers.has(handler.kind)) {
      throw new Error(`Signature handler for ${handler.kind} already exists`);
    }
    this.handlers.set(handler.kind, handler);
  }

  find(kind: SignatureRequestKind): SignatureSubjectHandler | undefined {
    return this.handlers.get(kind);
  }
}
