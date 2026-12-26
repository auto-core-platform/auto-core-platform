import type {
  ImmutablePdfObject,
  PdfStorage,
} from '../../../../common/pdf/pdf-storage.js';
import { resolvePdfStorageBucket } from '../../../../common/pdf/pdf-bucket.js';
import { hashIdempotencyBody } from '../../../../customer/customer-create-idempotency.service.js';
import { getErrorCode } from '../../../../invoices/invoice-pdf-archive.helpers.js';
import type { DunningNoticeSnapshot } from '../dunning-notice.snapshot.js';

const DOCUMENT_KIND = 'DUNNING_NOTICE';

export function dunningNoticeArchiveIdentity(
  tenantId: string,
  noticeId: string,
  snapshot: DunningNoticeSnapshot,
) {
  return {
    tenant_id: tenantId,
    dunning_notice_id: noticeId,
    document_kind: DOCUMENT_KIND,
    snapshot_sha256: hashIdempotencyBody(snapshot),
  };
}

/** Create-only upload; a losing parallel writer (412) adopts the winner's object. */
export async function publishDunningNoticePdf(
  storage: PdfStorage,
  identity: ReturnType<typeof dunningNoticeArchiveIdentity>,
  pdf: Buffer,
): Promise<ImmutablePdfObject> {
  const key = `dunning-notice-archives/${identity.tenant_id}/${identity.dunning_notice_id}/${identity.snapshot_sha256}.pdf`;
  try {
    return await storage.publishImmutableObject({
      key,
      body: pdf,
      contentType: 'application/pdf',
      customMetadata: identity,
    });
  } catch (error) {
    if (getErrorCode(error) !== 412) throw error;
    return storage.readImmutableObjectByKey({
      bucket: resolvePdfStorageBucket(),
      key,
      validateMetadata: (metadata) =>
        Object.entries(identity).every(
          ([name, value]) => metadata[name] === value,
        ),
    });
  }
}
