import { describe, expect, it } from 'vitest'
import type { CheckInQueuedPhotoRecord } from './check-in-offline-store'
import { checkInFooterReason } from './check-in-complete-blocker'
import {
  checkInPhotoBlock,
  liveSessionMedia,
  pendingCheckInPhotos,
  unassignedPhotoIds,
  withoutMissingPhotos,
} from './check-in-review-photos'

const queued = (clientUploadId: string, status: string, nextRetryAt: number | null) =>
  ({ clientUploadId, status, nextRetryAt }) as CheckInQueuedPhotoRecord

describe('check-in review photos (AUT-3918)', () => {
  const pending = pendingCheckInPhotos([
    queued('fresh', 'queued', null),
    queued('sending', 'uploading', null),
    queued('retrying', 'failed', 1),
    queued('given-up', 'failed', null),
  ])

  it('marks only uploads that gave up as missing', () => {
    expect(pending).toEqual({ fresh: 'waiting', sending: 'waiting', retrying: 'waiting', 'given-up': 'missing' })
  })

  it('blocks completion while photos are waiting, not once they are only missing', () => {
    expect(checkInPhotoBlock({ pending, mediaUnavailable: false })).toEqual({ kind: 'photosWaiting', count: 3 })
    expect(checkInPhotoBlock({ pending: { a: 'missing' }, mediaUnavailable: false })).toBeNull()
    expect(checkInPhotoBlock({ pending: {}, mediaUnavailable: true })).toEqual({ kind: 'photosUnavailable' })
  })

  it('lists uploaded and pending photos that no damage marker shows, once each', () => {
    const media = ['marked', 'free', 'fresh'].map((id) => ({ id, purpose: 'CHECK_IN' as const, mime_type: 'image/png', size_bytes: 1 }))
    const markers = [{ id: 'm', zone_id: 'ROOF' as const, type: 'DENT' as const, note: '', media_ids: ['marked'] }]
    expect(unassignedPhotoIds(media, { fresh: 'waiting', queuedOnly: 'waiting' }, markers)).toEqual(['free', 'fresh', 'queuedOnly'])
  })

  it('drops only given-up photos from a marker and keeps the marker', () => {
    const snapshot = { damage_markers: [{ id: 'm', media_ids: ['gone', 'sending', 'saved'] }] } as unknown as Parameters<typeof withoutMissingPhotos>[0]
    const sent = withoutMissingPhotos(snapshot, [queued('gone', 'failed', null), queued('sending', 'uploading', null)])
    expect(sent.damage_markers).toEqual([{ id: 'm', media_ids: ['sending', 'saved'] }])
    expect(withoutMissingPhotos(snapshot, [])).toBe(snapshot)
  })

  it('forgets a local photo that is neither queued nor confirmed', () => {
    const entry = (id: string, processing_status: 'PENDING' | 'READY') =>
      ({ id, processing_status, purpose: 'CHECK_IN' as const, mime_type: 'image/png', size_bytes: 1 })
    const entries = [entry('discarded', 'PENDING'), entry('queued', 'PENDING'), entry('done', 'READY')]
    expect(liveSessionMedia(entries, [queued('queued', 'queued', null)]).map((item) => item.id)).toEqual(['queued', 'done'])
  })

  it('names missing fields before waiting photos', () => {
    const input = { nextBlockedByChecklist: false, requiredChecksOpen: 0, reviewing: true, photoBlock: { kind: 'photosWaiting' as const, count: 1 } }
    expect(checkInFooterReason({ ...input, missingFields: ['name'] })).toEqual({ kind: 'complete', fields: ['name'] })
    expect(checkInFooterReason({ ...input, missingFields: [] })).toEqual({ kind: 'photosWaiting', count: 1 })
  })
})
