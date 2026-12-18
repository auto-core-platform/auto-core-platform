import { Injectable } from '@nestjs/common';
import type {
  Prisma,
  SignatureRequest,
  SignatureRequestKind,
} from '@prisma/client';
import type { SignatureFolderInput } from './signature-provider.port.js';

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
 * One handler per request kind (ADR-0049 §1, §5.3). The core never imports estimate or consent services: a
 * handler builds the outbound document and applies a completed signature to its domain inside the core's
 * transaction.
 */
export interface SignatureSubjectHandler {
  readonly kind: SignatureRequestKind;
  buildDocument(request: SignatureRequest): Promise<SignatureDocumentBuild>;
  applySigned(
    tx: Prisma.TransactionClient,
    request: SignatureRequest,
    evidence: SignatureEvidence,
  ): Promise<void>;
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
