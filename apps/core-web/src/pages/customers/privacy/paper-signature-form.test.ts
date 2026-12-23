import { describe, expect, it } from 'vitest'

import type { PrivacyControllerState } from '@/api/customer-privacy-declarations'
import { initialPaperForm, MAX_PAPER_FILE_BYTES, paperBlockedReason, paperFormData, type PaperForm } from './paper-signature-form'

const version = (id: string) => ({
  templateVersionId: id,
  noticeTextVersion: id,
  consents: [
    { purpose: 'NEWSLETTER' as const, channel: 'EMAIL' as const, text: 'Newsletter' },
    { purpose: 'SEASONAL_OFFERS' as const, channel: 'POST' as const, text: 'Angebote' },
  ],
})

const state = (currentId: string | null): PrivacyControllerState => ({
  controllerLegalEntityId: 'le-1',
  controllerName: 'Demo GmbH',
  customerType: 'PRIVATE',
  currentVersion: currentId ? { templateVersionId: currentId, versionNumber: 1, noticeTextVersion: currentId } : null,
  paperVersions: [version('v3'), version('v2')],
  newVersionOpen: false,
  receipts: [],
  requests: [],
})

const file = (size: number) => ({ size }) as File
const form = (overrides: Partial<PaperForm>): PaperForm => ({ ...initialPaperForm(state('v2')), ...overrides })

describe('paper signature form (AUT-2833)', () => {
  it('WHEN the dialog opens THEN the published version is chosen and no consent is ticked', () => {
    expect(initialPaperForm(state('v2'))).toEqual({ templateVersionId: 'v2', signedOn: '', file: null, granted: new Set() })
    expect(initialPaperForm(state(null)).templateVersionId).toBe('v3')
  })

  it('WHEN date or file is missing or the file too large THEN saving is blocked with that reason', () => {
    expect(paperBlockedReason(form({}))).toBe('dateAndFile')
    expect(paperBlockedReason(form({ file: file(1) }))).toBe('date')
    expect(paperBlockedReason(form({ signedOn: '2020-01-02' }))).toBe('file')
    expect(paperBlockedReason(form({ signedOn: '2020-01-02', file: file(MAX_PAPER_FILE_BYTES + 1) }))).toBe('fileTooLarge')
    expect(paperBlockedReason(form({ signedOn: '2020-01-02', file: file(1) }))).toBeNull()
  })

  it('WHEN boxes are ticked THEN only those of the chosen version are sent', () => {
    const body = paperFormData('le-1', form({ signedOn: '2020-01-02', granted: new Set(['NEWSLETTER:EMAIL', 'OTHER:SMS']) }), version('v2'))
    expect(body.getAll('granted')).toEqual(['NEWSLETTER:EMAIL'])
    expect(body.get('templateVersionId')).toBe('v2')
    expect(body.has('file')).toBe(false)
  })
})
