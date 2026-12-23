import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  processCheckInPhotoQueue,
  removeQueuedCheckInPhoto,
  resetCheckInPhotoQueueProcessorLocks,
} from './check-in-offline-photo-queue'

const uploadWorkshopCheckInMedia = vi.fn()
const deleteWorkshopCheckInMedia = vi.fn()

vi.mock('@/api/workshop-check-in', () => ({
  uploadWorkshopCheckInMedia: (...args: unknown[]) => uploadWorkshopCheckInMedia(...args),
  deleteWorkshopCheckInMedia: (...args: unknown[]) => deleteWorkshopCheckInMedia(...args),
}))

const listQueuedPhotosForScope = vi.fn()
const upsertQueuedPhoto = vi.fn()
const deleteQueuedPhoto = vi.fn()

vi.mock('./check-in-offline-store', () => ({
  listQueuedPhotosForScope: (...args: unknown[]) => listQueuedPhotosForScope(...args),
  upsertQueuedPhoto: (...args: unknown[]) => upsertQueuedPhoto(...args),
  deleteQueuedPhoto: (...args: unknown[]) => deleteQueuedPhoto(...args),
  clearPhotoQueueRetryDelays: vi.fn(),
}))

const context = {
  scope: { userId: 'u', tenantId: 't', siteId: 's', orderId: 'order-1', checkInId: 'c' },
  getExpectedRevision: () => 1,
  onRevisionChange: vi.fn(),
  onRefreshRevision: vi.fn().mockResolvedValue(1),
  onUploaded: vi.fn(),
  isPaused: () => false,
}

const photo = {
  clientUploadId: 'photo-a',
  scopeKey: 'scope',
  orderId: 'order-1',
  fileName: 'a.jpg',
  mimeType: 'image/jpeg',
  sizeBytes: 1,
  blob: new Blob(['x']),
  status: 'queued' as const,
  attempts: 0,
  nextRetryAt: null,
  createdAt: 1,
  lastErrorCode: null,
}

const uploaded = { media: { id: 'photo-a' }, httpStatus: 201 }

describe('AUT-3908: removing a queued check-in photo', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetCheckInPhotoQueueProcessorLocks()
    upsertQueuedPhoto.mockResolvedValue(undefined)
    deleteQueuedPhoto.mockResolvedValue(undefined)
    listQueuedPhotosForScope.mockResolvedValue([])
  })

  it('never sends a photo that was removed before its turn', async () => {
    listQueuedPhotosForScope.mockResolvedValueOnce([photo])
    await removeQueuedCheckInPhoto('photo-a')
    await processCheckInPhotoQueue(context)

    expect(deleteQueuedPhoto).toHaveBeenCalledWith('photo-a')
    expect(uploadWorkshopCheckInMedia).not.toHaveBeenCalled()
    expect(upsertQueuedPhoto).not.toHaveBeenCalled()
  })

  it('deletes the photo on the server when it was removed during the upload', async () => {
    listQueuedPhotosForScope.mockResolvedValueOnce([photo])
    uploadWorkshopCheckInMedia.mockImplementation(async () => {
      await removeQueuedCheckInPhoto('photo-a')
      return uploaded
    })
    deleteWorkshopCheckInMedia.mockResolvedValue({ revision: 3 })
    await processCheckInPhotoQueue(context)

    expect(deleteWorkshopCheckInMedia).toHaveBeenCalledWith('order-1', 'photo-a', 2)
    expect(context.onRevisionChange).toHaveBeenLastCalledWith(3)
    expect(context.onUploaded).not.toHaveBeenCalled()
  })

  it('shows the photo again when that server delete fails', async () => {
    listQueuedPhotosForScope.mockResolvedValueOnce([photo])
    uploadWorkshopCheckInMedia.mockImplementation(async () => {
      await removeQueuedCheckInPhoto('photo-a')
      return uploaded
    })
    deleteWorkshopCheckInMedia.mockRejectedValue(new Error('offline'))
    await processCheckInPhotoQueue(context)

    expect(context.onUploaded).toHaveBeenCalledWith({ id: 'photo-a' })
  })

  it('does not queue a removed photo again when its upload fails', async () => {
    listQueuedPhotosForScope.mockResolvedValueOnce([photo])
    uploadWorkshopCheckInMedia.mockImplementation(async () => {
      await removeQueuedCheckInPhoto('photo-a')
      throw new Error('network')
    })
    await processCheckInPhotoQueue(context)

    // Only the "uploading" marks from before the request were written.
    expect(upsertQueuedPhoto.mock.calls.map(([written]) => (written as { status: string }).status)).toEqual([
      'uploading',
      'uploading',
    ])
  })
})
