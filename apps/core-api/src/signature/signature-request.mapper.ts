import type { SignatureRequest } from '@prisma/client';
import type {
  SignatureRequestDetailResponseDto,
  SignatureRequestResponseDto,
} from './signature-request.dto.js';

const iso = (value: Date | null): string | null => value?.toISOString() ?? null;

/** The staff-facing view of a request: status, times and error codes only. */
export function toSignatureRequestDto(
  request: SignatureRequest,
): SignatureRequestResponseDto {
  return {
    id: request.id,
    kind: request.kind,
    channel: request.channel,
    status: request.status,
    cancelReason: request.cancel_reason,
    recipientEmail: request.recipient_email,
    signeeName: request.signee_name,
    createdAt: request.created_at.toISOString(),
    sentAt: iso(request.sent_at),
    signedAt: iso(request.signed_at),
    expiredAt: iso(request.expired_at),
    cancelledAt: iso(request.cancelled_at),
    lateSignatureAt: iso(request.late_signature_at),
    lastObservedAt: iso(request.last_observed_at),
    lastErrorType: request.last_error_type,
    lastErrorCode: request.last_error_code,
    remindCount: request.remind_count,
    lastRemindedAt: iso(request.last_reminded_at),
    hasSignedDocument: request.signed_pdf_key !== null,
  };
}

/** The request with its evidence metadata ("Nachweis"): times, device, place and hashes only. */
export function toSignatureRequestDetailDto(
  request: SignatureRequest,
): SignatureRequestDetailResponseDto {
  return {
    ...toSignatureRequestDto(request),
    evidence: {
      signedAt: iso(request.signed_at),
      signingClientTime: iso(request.signing_client_time),
      signeeName: request.signee_name,
      signeeEmail: request.signee_email,
      signingLocation: request.signing_location,
      signingClientName: request.signing_client_name,
      signingClientTimeZone: request.signing_client_time_zone,
      documentSha256: request.document_sha256,
      signedPdfSha256: request.signed_pdf_sha256,
      evidenceSha256: request.evidence_sha256,
      integrityAlertAt: iso(request.integrity_alert_at),
    },
  };
}
