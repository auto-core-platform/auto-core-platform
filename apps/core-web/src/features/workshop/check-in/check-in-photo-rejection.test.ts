// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { uploadWorkshopCheckInMedia } from '@/api/workshop-check-in'
import { withoutMedia, type CheckInDraftSnapshot } from './check-in-draft'
import {
  flushPhotoQueueRetries,
  processCheckInPhotoQueue,
  resetCheckInPhotoQueueProcessorLocks,
} from './check-in-offline-photo-queue'
import { buildCheckInOfflineScopeKey } from './check-in-offline-scope'
import {
  clearQueuedPhotosForScope,
  listQueuedPhotosForScope,
  upsertQueuedPhoto,
} from './check-in-offline-store'
import { splitQueuedPhotos } from './check-in-queued-photos'

vi.mock('@/api/workshop-check-in', () => ({ uploadWorkshopCheckInMedia: vi.fn() }))

const scope = { userId: 'u', tenantId: 't', siteId: 's', orderId: 'order-1', checkInId: 'ci-1' }
const upload = vi.mocked(uploadWorkshopCheckInMedia)

function queued(clientUploadId: string, createdAt: number) {
  return {
    clientUploadId,
    scopeKey: buildCheckInOfflineScopeKey(scope),
    orderId: scope.orderId,
    fileName: 'a.jpg',
    mimeType: 'image/jpeg',
    sizeBytes: 1,
    blob: new Blob(['x']),
    status: 'queued' as const,
    attempts: 0,
    nextRetryAt: null,
    createdAt,
    lastErrorCode: null,
  }
}

function context() {
  return {
    scope,
    getExpectedRevision: () => 1,
    onRevisionChange: vi.fn(),
    onRefreshRevision: vi.fn(async () => undefined),
    onUploaded: vi.fn(),
    onRejected: vi.fn(),
    isPaused: () => false,
  }
}

describe('rejected check-in photos', () => {
  beforeEach(async () => {
    resetCheckInPhotoQueueProcessorLocks()
    upload.mockReset()
    await clearQueuedPhotosForScope(scope)
  })

  it.each([
    ['CHECK_IN_MEDIA_INVALID', { status: 422, code: 'CHECK_IN_MEDIA_INVALID' }],
    ['HTTP 413', { status: 413 }],
  ])('%s is final: never sent again, the next photo still goes out', async (_name, error) => {
    await upsertQueuedPhoto(queued('bad', 1))
    await upsertQueuedPhoto(queued('good', 2))
    upload.mockRejectedValueOnce(error).mockResolvedValue({ media: { id: 'good' } as never, httpStatus: 201 })
    const ctx = context()

    await processCheckInPhotoQueue(ctx)
    await flushPhotoQueueRetries(scope, ctx)

    expect(upload).toHaveBeenCalledTimes(2)
    expect(ctx.onRejected).toHaveBeenCalledTimes(1)
    const rows = await listQueuedPhotosForScope(scope)
    expect(rows.map((row) => [row.clientUploadId, row.status])).toEqual([['bad', 'rejected']])
    expect(splitQueuedPhotos(rows).waitingPhotoIds).toEqual([])
    expect(splitQueuedPhotos(rows).rejectedPhotos).toHaveLength(1)
  })
})

describe('withoutMedia', () => {
  const snapshot = {
    damage_markers: [{ id: 'm', zone_id: 'ROOF', type: 'DENT', note: '', media_ids: ['a', 'b'] }],
  } as unknown as CheckInDraftSnapshot

  it('keeps the damage and drops only the unsent photo link', () => {
    expect(withoutMedia(snapshot, ['b']).damage_markers).toEqual([
      { ...snapshot.damage_markers[0], media_ids: ['a'] },
    ])
  })

  it('returns the same snapshot when nothing is held back', () => {
    expect(withoutMedia(snapshot, ['z'])).toBe(snapshot)
  })
})
