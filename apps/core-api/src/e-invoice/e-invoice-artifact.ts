import { createHash } from 'node:crypto';
import type {
  EInvoiceArtifact,
  EInvoiceDocument,
  EInvoiceStage,
  EInvoiceValidation,
} from '@prisma/client';
import { resolveSecretKek } from '../common/crypto/secret-envelope.js';
import { resolvePdfStorageBucket } from '../common/pdf/pdf-bucket.js';
import type { PdfStorage } from '../common/pdf/pdf-storage.js';
import type { EInvoiceProfile } from '../finance/einvoice/einvoice-profile.registry.js';
import { getErrorCode } from '../invoices/invoice-pdf-archive.helpers.js';
import {
  type EInvoiceArtifactKind,
  openEInvoiceStage,
} from './e-invoice-stage.js';

export type PublishableDocument = EInvoiceDocument & {
  stages: EInvoiceStage[];
  validations: EInvoiceValidation[];
  artifacts: EInvoiceArtifact[];
};

/** What must be archived and verified before a document of this profile may be delivered. */
const REQUIRED_KINDS: Record<
  EInvoiceProfile['profileCode'],
  EInvoiceArtifactKind[]
> = {
  ZUGFERD_EN16931: ['XML', 'HYBRID'],
  XRECHNUNG_CII_3_0: ['XML'],
};

const FILES = {
  XML: { name: 'factur-x.xml', mediaType: 'application/xml' },
  HYBRID: { name: 'hybrid.pdf', mediaType: 'application/pdf' },
} as const;

/**
 * Why a publication stopped. `quarantine` means the evidence contradicts itself and needs a
 * person; otherwise a later run repeats the step. The code is all that is stored or logged.
 */
export class EInvoicePublicationFault extends Error {
  constructor(
    readonly quarantine: boolean,
    readonly code: string,
  ) {
    super(code);
    this.name = 'EInvoicePublicationFault';
  }
}

const quarantine = (code: string) => new EInvoicePublicationFault(true, code);
const retry = (code: string) => new EInvoicePublicationFault(false, code);

export function requiredEInvoiceKinds(
  profileCode: string,
): EInvoiceArtifactKind[] {
  const kinds = (REQUIRED_KINDS as Record<string, EInvoiceArtifactKind[]>)[
    profileCode
  ];
  if (!kinds) throw quarantine('PROFILE_UNKNOWN');
  return kinds;
}

const sha256Of = (bytes: Buffer) =>
  createHash('sha256').update(bytes).digest('hex');

/** The staged bytes, proven against the digest committed with the document number. */
function stagedBytes(
  document: PublishableDocument,
  stage: EInvoiceStage,
  kind: EInvoiceArtifactKind,
): Buffer {
  const kek = resolveSecretKek();
  if (!kek) throw retry('STAGE_UNREADABLE');
  let bytes: Buffer;
  try {
    bytes = openEInvoiceStage({
      tenantId: document.tenant_id,
      documentId: document.id,
      kind,
      encrypted: stage.encrypted_bytes,
      kek,
    });
  } catch {
    throw retry('STAGE_UNREADABLE');
  }
  const sha256 = sha256Of(bytes);
  if (
    sha256 !== stage.sha256 ||
    (kind === 'XML' && sha256 !== document.xml_sha256)
  ) {
    throw quarantine('STAGE_DIGEST_MISMATCH');
  }
  return bytes;
}

/** An already recorded artifact must still be exactly what is stored under its key. */
async function assertUnchanged(
  storage: PdfStorage,
  artifact: EInvoiceArtifact,
): Promise<void> {
  const stored = await storage.inspectImmutableObject({
    bucket: artifact.bucket,
    key: artifact.object_key,
  });
  if (
    stored?.generation !== artifact.object_generation ||
    stored.sha256 !== artifact.sha256
  ) {
    throw quarantine('OBJECT_MISMATCH');
  }
}

async function createOnly(
  storage: PdfStorage,
  params: Parameters<PdfStorage['publishImmutableObject']>[0],
): Promise<void> {
  try {
    await storage.publishImmutableObject(params);
  } catch (error) {
    // 412: the object exists, e.g. after a lost acknowledgement. It is compared below.
    if (getErrorCode(error) !== 412) throw retry('UPLOAD_UNCONFIRMED');
  }
}

/**
 * Publishes one artifact create-only and reads generation and digest back before anything is
 * recorded. Returns `waiting` while the hybrid has not been packaged yet, otherwise the row to
 * record, or null when it is already recorded and unchanged.
 */
export async function publishEInvoiceArtifact(
  storage: PdfStorage,
  document: PublishableDocument,
  kind: EInvoiceArtifactKind,
) {
  const recorded = document.artifacts.find((row) => row.kind === kind);
  if (recorded) {
    await assertUnchanged(storage, recorded);
    return null;
  }
  const stage = document.stages.find((row) => row.kind === kind);
  if (!stage) {
    if (kind === 'HYBRID') return 'waiting' as const;
    throw quarantine('STAGE_MISSING');
  }
  const body = stagedBytes(document, stage, kind);
  const validation = document.validations.find(
    (row) =>
      row.content_sha256 === document.xml_sha256 && row.outcome === 'ACCEPT',
  );
  if (!validation) throw quarantine('EVIDENCE_MISSING');

  const bucket = resolvePdfStorageBucket();
  const key = `e-invoices/${document.tenant_id}/${document.id}/${FILES[kind].name}`;
  const binding = {
    tenant_id: document.tenant_id,
    document_id: document.id,
    artifact_kind: kind,
    snapshot_sha256: document.snapshot_sha256,
    profile_code: document.profile_code,
    profile_version: document.profile_version,
  };
  await createOnly(storage, {
    key,
    body,
    contentType: FILES[kind].mediaType,
    customMetadata: binding,
  });
  const stored = await storage.inspectImmutableObject({ bucket, key });
  if (!stored) throw retry('OBJECT_UNVERIFIED');
  const bound = Object.entries(binding).every(
    ([name, value]) => stored.customMetadata[name] === value,
  );
  if (stored.sha256 !== stage.sha256 || !bound) {
    throw quarantine('OBJECT_MISMATCH');
  }
  return {
    tenant_id: document.tenant_id,
    document_id: document.id,
    kind,
    bucket,
    object_key: key,
    object_generation: stored.generation,
    sha256: stored.sha256,
    size_bytes: BigInt(body.length),
    media_type: FILES[kind].mediaType,
    profile_code: document.profile_code,
    profile_version: document.profile_version,
    validation_id: validation.id,
    validation_outcome: validation.outcome,
    verified_at: new Date(),
  };
}

/**
 * The gate for removing staging copies: a read of each recorded generation confirms the
 * committed digest of the complete required set.
 */
export async function assertEInvoiceArchiveVerified(
  storage: PdfStorage,
  document: Omit<PublishableDocument, 'validations'>,
): Promise<void> {
  for (const kind of requiredEInvoiceKinds(document.profile_code)) {
    const artifact = document.artifacts.find((row) => row.kind === kind);
    if (!artifact) throw quarantine('ARTIFACT_MISSING');
    const committed =
      kind === 'XML'
        ? document.xml_sha256
        : (document.stages.find((row) => row.kind === kind)?.sha256 ??
          artifact.sha256);
    const stored = await storage.inspectImmutableObject({
      bucket: artifact.bucket,
      key: artifact.object_key,
      generation: artifact.object_generation,
    });
    if (stored?.sha256 !== committed || artifact.sha256 !== committed) {
      throw quarantine('OBJECT_MISMATCH');
    }
  }
}
