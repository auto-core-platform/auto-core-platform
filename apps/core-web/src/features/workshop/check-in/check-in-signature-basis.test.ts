import { describe, expect, it } from 'vitest'
import type { WorkshopCheckInMedia } from '@/api/workshop-check-in'
import type { CheckInDraftSnapshot } from './check-in-draft'
import { checkInSignatureBasis } from './check-in-signature-basis'

const draft = {
  odometer: 87000,
  damage_markers: [{ id: 'm1', zone_id: 'ROOF', type: 'SCRATCH', note: '', media_ids: [] }],
} as unknown as CheckInDraftSnapshot

const photo = (id: string, extra: Partial<WorkshopCheckInMedia> = {}): WorkshopCheckInMedia => ({
  id,
  purpose: 'CHECK_IN',
  mime_type: 'image/jpeg',
  size_bytes: 1,
  ...extra,
})

const basis = (media: WorkshopCheckInMedia[], queued: string[] = []) =>
  checkInSignatureBasis(draft, undefined, [media, undefined], queued.map((clientUploadId) => ({ clientUploadId, status: 'queued', nextRetryAt: null })))

describe('check-in signature basis', () => {
  it('stays the same when a queued photo finishes uploading or gets a preview', () => {
    const queued = basis([], ['p1', 'p2'])
    expect(basis([photo('p2', { preview_url: 'https://preview' }), photo('p1')])).toBe(queued)
    expect(basis([photo('p1')], ['p1', 'p2'])).toBe(queued)
  })

  it('changes with a new photo, but not with the uploaded signature', () => {
    expect(basis([photo('p1')])).not.toBe(basis([]))
    expect(basis([photo('s1', { purpose: 'CHECK_IN_SIGNATURE' })])).toBe(basis([]))
  })

  it('changes when an upload gives up, because the photo is then missing from the record', () => {
    const queue = (status: 'uploading' | 'failed', nextRetryAt: number | null) =>
      checkInSignatureBasis(draft, undefined, [], [{ clientUploadId: 'p1', status, nextRetryAt }])
    expect(queue('failed', 5)).toBe(queue('uploading', null))
    expect(queue('failed', null)).not.toBe(queue('uploading', null))
  })

  it('ignores the key order of entries returned by the server', () => {
    const reordered = {
      damage_markers: [{ media_ids: [], note: '', type: 'SCRATCH', zone_id: 'ROOF', id: 'm1' }],
      odometer: 87000,
    } as unknown as CheckInDraftSnapshot
    expect(checkInSignatureBasis(reordered, undefined, [], [])).toBe(checkInSignatureBasis(draft, undefined, [], []))
  })
})
