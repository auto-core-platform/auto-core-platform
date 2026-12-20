import { Inject, Injectable } from '@nestjs/common';
import type { AutosignConnection, SignatureRequest } from '@prisma/client';
import { createHash } from 'node:crypto';
import { resolvePdfStorageBucket } from '../common/pdf/pdf-bucket.js';
import { PdfStorage } from '../common/pdf/pdf-storage.js';
import type {
  PdfArchiveObjectMetadata,
  ImmutablePdfObject,
} from '../common/pdf/pdf-storage.js';
import {
  SignatureProviderError,
  SIGNATURE_PROVIDER,
  type SignatureFolderObservation,
  type SignatureProviderConnection,
  type SignatureProviderPort,
} from './signature-provider.port.js';
import { SIGNED_PDF_MAX_BYTES } from './signature-status.js';

/** Stable ACP error codes. They go to the acknowledgement message and the logs, never provider text. */
export class SignatureEvidenceError extends Error {
  constructor(readonly code: 'EVIDENCE_DOWNLOAD_FAILED' | 'EVIDENCE_INVALID') {
    super(code);
    this.name = 'SignatureEvidenceError';
  }
}

export type StoredSignatureEvidence = {
  signedPdf: {
    bucket: string;
    key: string;
    generation: string;
    sha256: string;
  };
  evidence: { key: string; sha256: string };
};

const PDF_MAGIC = Buffer.from('%PDF-');
const ADAPTER_VERSION = 'autosign-v1';

export function signatureEvidenceKeys(request: {
  tenant_id: string;
  id: string;
}): { signedPdf: string; evidence: string } {
  const prefix = `signatures/${request.tenant_id}/${request.id}`;
  return {
    signedPdf: `${prefix}/signed.pdf`,
    evidence: `${prefix}/evidence.json`,
  };
}

/**
 * Evidence storage (ADR-0049 §7.1): the version-pinned signed PDF and a manifest, both published create-only under
 * deterministic keys. A retry after a failed commit finds the objects it wrote before and adopts them.
 */
@Injectable()
export class SignatureEvidenceService {
  constructor(
    private readonly storage: PdfStorage,
    @Inject(SIGNATURE_PROVIDER)
    private readonly provider: SignatureProviderPort,
  ) {}

  async store(input: {
    request: SignatureRequest;
    connection: Pick<AutosignConnection, 'id'>;
    credentials: SignatureProviderConnection;
    observation: SignatureFolderObservation;
    observedAt: Date;
    /** The version ACP pinned; an adopted request has just pinned the observed one. */
    versionId: string;
    clamped: boolean;
  }): Promise<StoredSignatureEvidence> {
    const { request } = input;
    const keys = signatureEvidenceKeys(request);
    const pdf = await this.download(input);
    const signedPdf = await this.publish(
      request,
      keys.signedPdf,
      pdf,
      'signed_pdf',
    );
    if (signedPdf.sha256 !== hashPdfBytes(pdf)) {
      // The object written by an earlier attempt differs from what autosign serves for the pinned version.
      throw new SignatureEvidenceError('EVIDENCE_INVALID');
    }
    const manifest = Buffer.from(
      JSON.stringify(this.manifest(input, hashPdfBytes(pdf)), null, 2),
      'utf8',
    );
    const evidence = await this.publish(
      request,
      keys.evidence,
      manifest,
      'evidence',
    );
    return {
      signedPdf: {
        bucket: signedPdf.bucket,
        key: signedPdf.key,
        generation: signedPdf.generation,
        sha256: signedPdf.sha256,
      },
      evidence: { key: evidence.key, sha256: evidence.sha256 },
    };
  }

  private async download(input: {
    request: SignatureRequest;
    credentials: SignatureProviderConnection;
    versionId: string;
  }): Promise<Buffer> {
    let bytes: Buffer;
    try {
      bytes = await this.provider.downloadSignedDocument(
        input.credentials,
        input.request.external_folder_id,
        input.versionId,
      );
    } catch (error) {
      if (error instanceof SignatureProviderError) {
        throw new SignatureEvidenceError('EVIDENCE_DOWNLOAD_FAILED');
      }
      throw error;
    }
    if (
      bytes.length === 0 ||
      bytes.length > SIGNED_PDF_MAX_BYTES ||
      !bytes.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)
    ) {
      throw new SignatureEvidenceError('EVIDENCE_INVALID');
    }
    return bytes;
  }

  private async publish(
    request: SignatureRequest,
    key: string,
    body: Buffer,
    kind: 'signed_pdf' | 'evidence',
  ): Promise<ImmutablePdfObject> {
    const customMetadata: PdfArchiveObjectMetadata = {
      tenant_id: request.tenant_id,
      signature_request_id: request.id,
      object_kind: kind,
    };
    try {
      return await this.storage.publishImmutableObject({
        key,
        body,
        contentType:
          kind === 'signed_pdf' ? 'application/pdf' : 'application/json',
        customMetadata,
      });
    } catch (error) {
      if (!isPreconditionFailure(error)) throw error;
      // Written by an earlier attempt: adopt it when it is ours.
      return this.storage.readImmutableObjectByKey({
        bucket: resolvePdfStorageBucket(),
        key,
        validateMetadata: (metadata) =>
          metadata.tenant_id === request.tenant_id &&
          metadata.signature_request_id === request.id &&
          metadata.object_kind === kind,
      });
    }
  }

  private manifest(
    input: {
      request: SignatureRequest;
      connection: Pick<AutosignConnection, 'id'>;
      observation: SignatureFolderObservation;
      observedAt: Date;
      versionId: string;
      clamped: boolean;
    },
    signedPdfSha256: string,
  ) {
    const { request, observation } = input;
    return {
      adapterVersion: ADAPTER_VERSION,
      signatureRequestId: request.id,
      kind: request.kind,
      channel: request.channel,
      connectionId: input.connection.id,
      folderId: request.external_folder_id,
      pinnedVersionId: input.versionId,
      sent: {
        documentSha256: request.document_sha256,
        sentAt: request.sent_at?.toISOString() ?? null,
      },
      observed: {
        at: input.observedAt.toISOString(),
        status: observation.status,
        version: observation.version,
        versions: observation.versions,
        signingDetails: observation.signingDetails,
        formFields: observation.formFields,
        actionType: observation.actionType,
        clientTimeClamped: input.clamped,
      },
      signedPdfSha256,
    };
  }
}

function hashPdfBytes(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function isPreconditionFailure(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return false;
  }
  return Number(error.code) === 412;
}
