import {
  decryptSecretEnvelope,
  encryptSecretEnvelope,
  secretEnvelopeContext,
} from '../common/crypto/secret-envelope.js';

export type EInvoiceArtifactKind = 'XML' | 'HYBRID';

/** The envelope takes text: XML is UTF-8, a hybrid PDF is binary and therefore base64. */
const STAGE_ENCODING = { XML: 'utf8', HYBRID: 'base64' } as const;

const stageContext = (tenantId: string, documentId: string) =>
  secretEnvelopeContext('e-invoice-stage', tenantId, documentId);

export function sealEInvoiceStage(params: {
  tenantId: string;
  documentId: string;
  kind: EInvoiceArtifactKind;
  bytes: Buffer;
  kek: Buffer;
}): Buffer<ArrayBuffer> {
  return Buffer.from(
    encryptSecretEnvelope(
      params.bytes.toString(STAGE_ENCODING[params.kind]),
      stageContext(params.tenantId, params.documentId),
      params.kek,
    ),
    'utf8',
  );
}

export function openEInvoiceStage(params: {
  tenantId: string;
  documentId: string;
  kind: EInvoiceArtifactKind;
  encrypted: Uint8Array;
  kek: Buffer;
}): Buffer {
  return Buffer.from(
    decryptSecretEnvelope(
      Buffer.from(params.encrypted).toString('utf8'),
      stageContext(params.tenantId, params.documentId),
      params.kek,
    ),
    STAGE_ENCODING[params.kind],
  );
}
