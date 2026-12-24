import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  processCheckInPhotoQueue,
  resetCheckInPhotoQueueProcessorLocks,
} from './check-in-offline-photo-queue'
import type { CheckInOfflineScope } from './check-in-offline-scope'
import { createCheckInSendTurn } from './check-in-send'

const uploadWorkshopCheckInMedia = vi.fn()

vi.mock('@/api/workshop-check-in', () => ({
  uploadWorkshopCheckInMedia: (...args: unknown[]) =>
    uploadWorkshopCheckInMedia(...args),
  fetchWorkshopCheckInRecord: vi.fn(),
}))

const listQueuedPhotosForScope = vi.fn()
const upsertQueuedPhoto = vi.fn()
const deleteQueuedPhoto = vi.fn()

vi.mock('./check-in-offline-store', () => ({
  listQueuedPhotosForScope: (...args: unknown[]) =>
    listQueuedPhotosForScope(...args),
  upsertQueuedPhoto: (...args: unknown[]) => upsertQueuedPhoto(...args),
  deleteQueuedPhoto: (...args: unknown[]) => deleteQueuedPhoto(...args),
  clearPhotoQueueRetryDelays: vi.fn(),
}))

const scope: CheckInOfflineScope = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  siteId: 'site-1',
  orderId: 'order-1',
  checkInId: 'check-in-1',
}

const baseContext = {
  scope,
  getExpectedRevision: () => 4,
  onRevisionChange: vi.fn(),
  onRefreshRevision: vi.fn().mockResolvedValue(5),
  onUploaded: vi.fn(),
  isPaused: () => false,
}

describe('processCheckInPhotoQueue', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetCheckInPhotoQueueProcessorLocks()
    upsertQueuedPhoto.mockResolvedValue(undefined)
    deleteQueuedPhoto.mockResolvedValue(undefined)
  })

  it('bumps expected revision only after HTTP 201', async () => {
    const photoA = {
      clientUploadId: 'photo-a',
      scopeKey: 'scope',
      orderId: 'order-1',
      fileName: 'a.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 10,
      blob: new Blob(['a']),
      status: 'queued' as const,
      attempts: 0,
      nextRetryAt: null,
      createdAt: 1,
      lastErrorCode: null,
    }
    const photoB = { ...photoA, clientUploadId: 'photo-b', createdAt: 2 }

    listQueuedPhotosForScope
      .mockResolvedValueOnce([photoA, photoB])
      .mockResolvedValueOnce([])

    uploadWorkshopCheckInMedia
      .mockResolvedValueOnce({ media: { id: 'media-a' }, httpStatus: 201 })
      .mockResolvedValueOnce({ media: { id: 'media-b' }, httpStatus: 201 })

    let revision = 4
    await processCheckInPhotoQueue({
      ...baseContext,
      getExpectedRevision: () => revision,
      onRevisionChange: (next) => {
        revision = next
      },
    })

    expect(uploadWorkshopCheckInMedia).toHaveBeenNthCalledWith(
      2,
      'order-1',
      expect.objectContaining({ expectedRevision: 5 }),
    )
    expect(revision).toBe(6)
  })

  it('notifies upload consumers only after queued photo deletion completes', async () => {
    listQueuedPhotosForScope.mockResolvedValueOnce([{
      clientUploadId: 'photo-a',
      scopeKey: 'scope',
      orderId: 'order-1',
      fileName: 'a.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 10,
      blob: new Blob(['a']),
      status: 'queued',
      attempts: 0,
      nextRetryAt: null,
      createdAt: 1,
      lastErrorCode: null,
    }]).mockResolvedValueOnce([])
    uploadWorkshopCheckInMedia.mockResolvedValueOnce({
      media: { id: 'media-a' },
      httpStatus: 201,
    })
    let finishDeletion!: () => void
    let deletionStarted!: () => void
    const started = new Promise<void>((resolve) => { deletionStarted = resolve })
    deleteQueuedPhoto.mockImplementationOnce(() => {
      deletionStarted()
      return new Promise<void>((resolve) => { finishDeletion = resolve })
    })
    const onUploaded = vi.fn()

    const processing = processCheckInPhotoQueue({ ...baseContext, onUploaded })
    await started
    const notifiedBeforeDeletion = onUploaded.mock.calls.length > 0
    finishDeletion()
    await processing

    expect(notifiedBeforeDeletion).toBe(false)
    expect(onUploaded).toHaveBeenCalledWith({ id: 'media-a' })
  })

  it('refetches revision on idempotent HTTP 200 without incrementing locally', async () => {
    const photo = {
      clientUploadId: 'photo-a',
      scopeKey: 'scope',
      orderId: 'order-1',
      fileName: 'a.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 10,
      blob: new Blob(['a']),
      status: 'queued' as const,
      attempts: 0,
      nextRetryAt: null,
      createdAt: 1,
      lastErrorCode: null,
    }

    listQueuedPhotosForScope.mockResolvedValueOnce([photo]).mockResolvedValueOnce([])
    uploadWorkshopCheckInMedia.mockResolvedValueOnce({
      media: { id: 'media-a' },
      httpStatus: 200,
    })

    const onRevisionChange = vi.fn()
    const onRefreshRevision = vi.fn().mockResolvedValue(9)

    await processCheckInPhotoQueue({
      ...baseContext,
      onRevisionChange,
      onRefreshRevision,
    })

    expect(onRefreshRevision).toHaveBeenCalled()
    expect(onRevisionChange).not.toHaveBeenCalled()
  })

  it('pauses on upload conflict without immediate replay', async () => {
    const photo = {
      clientUploadId: 'photo-a',
      scopeKey: 'scope',
      orderId: 'order-1',
      fileName: 'a.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 10,
      blob: new Blob(['a']),
      status: 'queued' as const,
      attempts: 0,
      nextRetryAt: null,
      createdAt: 1,
      lastErrorCode: null,
    }

    listQueuedPhotosForScope.mockResolvedValueOnce([photo]).mockResolvedValueOnce([])
    uploadWorkshopCheckInMedia.mockRejectedValue({
      code: 'CHECK_IN_CONFLICT',
      status: 409,
    })
    const onUploadConflict = vi.fn()

    await processCheckInPhotoQueue({
      ...baseContext,
      onUploadConflict,
    })

    expect(onUploadConflict).toHaveBeenCalled()
    expect(upsertQueuedPhoto).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'failed',
        nextRetryAt: null,
        lastErrorCode: 'CHECK_IN_CONFLICT',
      }),
    )
  })

  it('keeps the retry attempts untouched while offline', async () => {
    vi.stubGlobal('navigator', { onLine: false })

    await processCheckInPhotoQueue(baseContext)

    expect(listQueuedPhotosForScope).not.toHaveBeenCalled()
    expect(uploadWorkshopCheckInMedia).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('waits for the running draft save and uploads with its revision', async () => {
    listQueuedPhotosForScope.mockReset()
    uploadWorkshopCheckInMedia.mockReset()
    const sendTurn = createCheckInSendTurn()
    let release = () => {}
    const draftSave = sendTurn.run(async () => {
      await new Promise<void>((resolve) => {
        release = resolve
      })
      sendTurn.noteRevision(4)
    })
    listQueuedPhotosForScope
      .mockResolvedValueOnce([
        { clientUploadId: 'photo-a', fileName: 'a.jpg', mimeType: 'image/jpeg', blob: new Blob(['a']), status: 'queued', attempts: 0, nextRetryAt: null, createdAt: 1 },
      ])
      .mockResolvedValue([])
    uploadWorkshopCheckInMedia.mockResolvedValue({ media: { id: 'media-a' }, httpStatus: 201 })

    const uploads = processCheckInPhotoQueue({ ...baseContext, sendTurn })
    await vi.waitFor(() => expect(upsertQueuedPhoto).toHaveBeenCalled())
    expect(uploadWorkshopCheckInMedia).not.toHaveBeenCalled()

    release()
    await Promise.all([draftSave, uploads])
    expect(uploadWorkshopCheckInMedia).toHaveBeenCalledWith('order-1', expect.objectContaining({ expectedRevision: 5 }))
    expect(sendTurn.revision(4)).toBe(6)
  })

  it.each([
    ['no earlier attempt is on record, so the refetched revision counts', undefined, 4],
    ['the same revision twice', 4, 5],
    ['attempts from different revisions, so the applied one is unknown', 3, 4],
  ])('notes its own replayed upload (200): %s', async (_name, sentRevision, expected) => {
    listQueuedPhotosForScope.mockReset()
    uploadWorkshopCheckInMedia.mockReset()
    const sendTurn = createCheckInSendTurn()
    listQueuedPhotosForScope
      .mockResolvedValueOnce([
        { clientUploadId: 'photo-a', fileName: 'a.jpg', mimeType: 'image/jpeg', blob: new Blob(['a']), status: 'failed', attempts: 1, nextRetryAt: null, createdAt: 1, sentRevision },
      ])
      .mockResolvedValue([])
    uploadWorkshopCheckInMedia.mockResolvedValue({ media: { id: 'media-a' }, httpStatus: 200 })

    await processCheckInPhotoQueue({ ...baseContext, sendTurn })

    expect(sendTurn.revision(4)).toBe(expected)
  })

  const queued = (id: string, extra: object = {}) => ({
    clientUploadId: id,
    fileName: 'a.jpg',
    mimeType: 'image/jpeg',
    blob: new Blob(['a']),
    status: 'queued',
    attempts: 0,
    nextRetryAt: null,
    createdAt: 1,
    ...extra,
  })
  const revisionsSent = () => uploadWorkshopCheckInMedia.mock.calls.map((call) => call[1].expectedRevision)

  it('retries a 409 once from the refetched revision, as after a draft save whose answer was lost', async () => {
    listQueuedPhotosForScope.mockReset()
    uploadWorkshopCheckInMedia.mockReset()
    listQueuedPhotosForScope.mockResolvedValueOnce([queued('photo-a')]).mockResolvedValue([])
    uploadWorkshopCheckInMedia
      .mockRejectedValueOnce({ code: 'CHECK_IN_CONFLICT', status: 409 })
      .mockResolvedValue({ media: { id: 'photo-a' }, httpStatus: 201 })
    const onUploadConflict = vi.fn()

    await processCheckInPhotoQueue({ ...baseContext, onUploadConflict })

    expect(revisionsSent()).toEqual([4, 5])
    expect(onUploadConflict).not.toHaveBeenCalled()
  })

  it('sends two photos queued before a reload from the revision the server holds', async () => {
    listQueuedPhotosForScope.mockReset()
    uploadWorkshopCheckInMedia.mockReset()
    // The first upload was applied (4 to 5) before the tab was dropped; the record now says 5.
    listQueuedPhotosForScope
      .mockResolvedValueOnce([queued('photo-a', { sentRevision: 4 }), queued('photo-b', { createdAt: 2 })])
      .mockResolvedValue([])
    uploadWorkshopCheckInMedia
      .mockResolvedValueOnce({ media: { id: 'photo-a' }, httpStatus: 200 })
      .mockResolvedValue({ media: { id: 'photo-b' }, httpStatus: 201 })
    const sendTurn = createCheckInSendTurn()

    await processCheckInPhotoQueue({ ...baseContext, getExpectedRevision: () => 5, sendTurn })

    expect(revisionsSent()).toEqual([5, 5])
    expect(sendTurn.revision(5)).toBe(6)
  })

  it('stores the sent revision on the device before the request starts', async () => {
    listQueuedPhotosForScope.mockReset()
    uploadWorkshopCheckInMedia.mockReset()
    listQueuedPhotosForScope.mockResolvedValueOnce([queued('photo-a')]).mockResolvedValue([])
    uploadWorkshopCheckInMedia.mockImplementation(async () => {
      expect(upsertQueuedPhoto).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'uploading', sentRevision: 4 }))
      return { media: { id: 'photo-a' }, httpStatus: 201 }
    })
    const onUploaded = vi.fn()

    await processCheckInPhotoQueue({ ...baseContext, onUploaded })

    expect(onUploaded).toHaveBeenCalled()
  })
})
