import type { TFunction } from 'i18next'

import type { SignatureRequest } from '@/api/estimate-signature'
import { getErrorBody } from '@/lib/error-utils'

/** The badge tone key of a request; a request ACP cancelled shows as "Zurückgezogen". */
export function signatureTone(status: SignatureRequest['status']): string {
  switch (status) {
    case 'PREPARING':
      return 'SIGNATURE_PREPARING'
    case 'SENT':
      return 'SIGNATURE_SENT'
    case 'PARTIALLY_SIGNED':
      return 'SIGNATURE_PARTIAL'
    case 'SIGNED':
      return 'SIGNATURE_SIGNED'
    case 'EXPIRED':
      return 'SIGNATURE_EXPIRED'
    case 'CANCELLED':
      return 'SIGNATURE_WITHDRAWN'
    case 'FAILED':
      return 'SIGNATURE_FAILED'
  }
}

/** `m…@example.com`: the advisor recognises the address, the card does not print it in full. */
export function maskEmail(email: string): string {
  const at = email.indexOf('@')
  if (at < 1) return '…'
  return `${email.slice(0, 1)}…${email.slice(at)}`
}

/** "Tablet", "Link per E-Mail an m…@x.at" or "Link zum Übergeben". */
export function describeSignatureChannel(request: SignatureRequest, t: TFunction<'workshop'>): string {
  if (request.channel === 'LINK_EMAIL') {
    return request.recipientEmail
      ? t('estimateSignature.channel.LINK_EMAIL_TO', { email: maskEmail(request.recipientEmail) })
      : t('estimateSignature.channel.LINK_EMAIL')
  }
  return t(`estimateSignature.channel.${request.channel}`)
}

export type SignatureWarning = 'late' | 'integrity'

/** The warning banner a request needs, with its next step; null when there is nothing to warn about. */
export function signatureWarning(request: SignatureRequest | null): SignatureWarning | null {
  if (!request) return null
  if (request.integrityAlertAt) return 'integrity'
  return request.lateSignatureAt ? 'late' : null
}

/** A readable message for an API error code of the signature routes; the generic one otherwise. */
export function describeSignatureError(error: unknown, t: TFunction<'workshop'>): string {
  const code = getErrorBody(error)?.code
  const key = code ? `estimateSignature.errors.${code}` : null
  if (key && t(key as never, { defaultValue: '' })) return t(key as never)
  return t('estimateSignature.errors.generic')
}
