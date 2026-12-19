import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'

import type { SignatureRequest } from '@/api/estimate-signature'
import { describeSignatureChannel, maskEmail, signatureTone, signatureWarning } from './estimate-signature-view'

const t = ((key: string, values?: { email?: string }) => (values?.email ? `${key}:${values.email}` : key)) as TFunction<'workshop'>
const request = (overrides: Partial<SignatureRequest>) => ({ channel: 'TABLET', ...overrides }) as SignatureRequest

describe('estimate signature view', () => {
  it('maps every status to a tone and shows a cancelled request as withdrawn', () => {
    expect(signatureTone('SENT')).toBe('SIGNATURE_SENT')
    expect(signatureTone('PARTIALLY_SIGNED')).toBe('SIGNATURE_PARTIAL')
    expect(signatureTone('CANCELLED')).toBe('SIGNATURE_WITHDRAWN')
  })

  it('masks the address and never prints it in full', () => {
    expect(maskEmail('maria@example.com')).toBe('m…@example.com')
    expect(maskEmail('invalid')).toBe('…')
  })

  it('describes the channel with the masked recipient', () => {
    expect(describeSignatureChannel(request({ channel: 'LINK_EMAIL', recipientEmail: 'maria@example.com' }), t)).toBe(
      'estimateSignature.channel.LINK_EMAIL_TO:m…@example.com',
    )
    expect(describeSignatureChannel(request({ channel: 'LINK_HANDOUT' }), t)).toBe('estimateSignature.channel.LINK_HANDOUT')
  })

  it('warns about an integrity alert before a late signature, and about nothing otherwise', () => {
    expect(signatureWarning(null)).toBeNull()
    expect(signatureWarning(request({ lateSignatureAt: '2026-10-11T08:00:00.000Z', integrityAlertAt: null }))).toBe('late')
    expect(
      signatureWarning(request({ lateSignatureAt: '2026-10-11T08:00:00.000Z', integrityAlertAt: '2026-10-11T09:00:00.000Z' })),
    ).toBe('integrity')
    expect(signatureWarning(request({ lateSignatureAt: null, integrityAlertAt: null }))).toBeNull()
  })
})
