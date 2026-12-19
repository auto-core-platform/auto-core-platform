import { describe, expect, it } from 'vitest'

import type { PrivacyManifestEntry, PrivacyPdfField } from '@/api/privacy-declaration-templates'
import { buildManifestRows, manifestBlockedReason, rowsToManifest } from './privacy-manifest-form'

const fields: PrivacyPdfField[] = [
  { name: 'ACP~RequestId', type: 'TEXT', checked: false, hidden: true },
  { name: 'consent_email', type: 'CHECKBOX', checked: false, hidden: false },
  { name: 'customer_name', type: 'TEXT', checked: false, hidden: false },
]
const consent: PrivacyManifestEntry = {
  pdfField: 'consent_email',
  kind: 'CONSENT',
  purpose: 'ORDER_COMMUNICATION',
  channel: 'EMAIL',
  required: false,
  textSnapshot: 'Ich willige ein.',
}

describe('privacy manifest form', () => {
  it('lists every form field except the hidden control fields and keeps manifest entries the PDF lacks', () => {
    const rows = buildManifestRows(fields, [consent, { ...consent, pdfField: 'gone', purpose: 'NEWSLETTER' }])
    expect(rows.map((row) => [row.pdfField, row.kind, row.pdfType])).toEqual([
      ['consent_email', 'CONSENT', 'CHECKBOX'],
      ['customer_name', 'NONE', 'TEXT'],
      ['gone', 'CONSENT', null],
    ])
  })

  it('round-trips a manifest and drops purpose and channel from non-consent rows', () => {
    const rows = buildManifestRows(fields, [consent])
    rows[1] = { ...rows[1], kind: 'PREFILL', purpose: 'NEWSLETTER', channel: 'SMS' }
    expect(rowsToManifest(rows)).toEqual([
      consent,
      { pdfField: 'customer_name', kind: 'PREFILL', required: false, textSnapshot: '' },
    ])
  })

  it('blocks saving a consent without purpose, channel or with a repeated pair', () => {
    const [row] = buildManifestRows(fields, [consent])
    expect(manifestBlockedReason([row])).toBeNull()
    expect(manifestBlockedReason([{ ...row, purpose: '' }])).toBe('purpose')
    expect(manifestBlockedReason([{ ...row, channel: '' }])).toBe('channel')
    expect(manifestBlockedReason([row, { ...row, pdfField: 'other' }])).toBe('pair')
    expect(manifestBlockedReason([{ ...row, kind: 'NOTICE', purpose: '' }])).toBeNull()
  })
})
