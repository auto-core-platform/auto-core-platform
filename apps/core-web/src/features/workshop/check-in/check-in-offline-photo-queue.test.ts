import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  flushPhotoQueueRetries,
  processCheckInPhotoQueue,
  resetCheckInPhotoQueueProcessorLocks,
} from './check-in-offline-photo-queue'
import { RequestTimeoutError } from '@/api/request-timeout'
import type { CheckInOfflineScope } from './check-in-offline-scope'
import { splitQueuedPhotos } from './check-in-queued-photos'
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

  it('tries a photo again later when the revision keeps moving, without immediate replay', async () => {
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
    await processCheckInPhotoQueue(baseContext)

    // Once at once, the next one after a delay.
    expect(uploadWorkshopCheckInMedia.mock.calls.length).toBeLessThanOrEqual(2)
    expect(upsertQueuedPhoto).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'failed', nextRetryAt: expect.any(Number), lastErrorCode: 'CHECK_IN_CONFLICT' }),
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

    await processCheckInPhotoQueue(baseContext)

    expect(revisionsSent()).toEqual([4, 5])
  })

  it('goes on with the next photo after one that got a 409 twice', async () => {
    listQueuedPhotosForScope.mockReset()
    uploadWorkshopCheckInMedia.mockReset()
    const conflict = { code: 'CHECK_IN_CONFLICT', status: 409 }
    listQueuedPhotosForScope
      .mockResolvedValueOnce([queued('photo-a'), queued('photo-b', { createdAt: 2 })])
      .mockResolvedValue([])
    uploadWorkshopCheckInMedia
      .mockRejectedValueOnce(conflict)
      .mockRejectedValueOnce(conflict)
      .mockResolvedValue({ media: { id: 'photo-b' }, httpStatus: 201 })

    await processCheckInPhotoQueue(baseContext)

    expect(uploadWorkshopCheckInMedia.mock.calls.map((call) => call[1].clientUploadId)).toEqual(['photo-a', 'photo-a', 'photo-b'])
  })

  /** A device store that keeps what is written, and a server whose revision moves with every read. */
  function openQueue(ids: string[], answer: (revision: number) => unknown) {
    const rows = new Map(ids.map((id, index) => [id, queued(id, { createdAt: index }) as Record<string, unknown>]))
    listQueuedPhotosForScope.mockReset()
    listQueuedPhotosForScope.mockImplementation(async () => [...rows.values()])
    upsertQueuedPhoto.mockImplementation(async (row: { clientUploadId: string }) => void rows.set(row.clientUploadId, row))
    deleteQueuedPhoto.mockImplementation(async (id: string) => void rows.delete(id))
    uploadWorkshopCheckInMedia.mockReset()
    uploadWorkshopCheckInMedia.mockImplementation(async (_order, { expectedRevision }) => answer(expectedRevision))
    let known = 4
    const onCompleted = vi.fn()
    const context = {
      ...baseContext,
      getExpectedRevision: () => known,
      onRefreshRevision: vi.fn(async () => (known += 1)),
      onCompleted,
    }
    return { rows, context, onCompleted }
  }
  const refuse = (code: string) => () => Promise.reject({ code, status: 409 })

  it('sends a newer revision with every retry after a 409, waits longer each time and then leaves it to the retry button', async () => {
    vi.useFakeTimers()
    try {
      const { rows, context } = openQueue(['photo-a'], refuse('CHECK_IN_CONFLICT'))
      await processCheckInPhotoQueue(context)
      expect(revisionsSent()).toEqual([4, 5])

      await vi.advanceTimersByTimeAsync(999)
      expect(revisionsSent()).toHaveLength(2)
      await vi.advanceTimersByTimeAsync(1)
      expect(revisionsSent()).toEqual([4, 5, 5, 6])

      await vi.advanceTimersByTimeAsync(3_999)
      expect(revisionsSent()).toHaveLength(4)
      await vi.advanceTimersByTimeAsync(1)
      expect(revisionsSent()).toEqual([4, 5, 5, 6, 6, 7])

      await vi.advanceTimersByTimeAsync(600_000)
      expect(revisionsSent()).toHaveLength(6)
      const left = rows.get('photo-a')
      expect(left).toMatchObject({ status: 'failed', nextRetryAt: null })
      // Refused uploads moved nothing: a later answer must not be taken for theirs.
      expect(left?.sentRevision).toBeUndefined()
      expect(splitQueuedPhotos([...rows.values()] as never).waitingPhotoIds).toEqual(['photo-a'])

      uploadWorkshopCheckInMedia.mockResolvedValue({ media: { id: 'photo-a' }, httpStatus: 201 })
      await flushPhotoQueueRetries(scope, context)
      expect(rows.size).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('gives up on a photo whose uploads get no answer in time, by the same rule', async () => {
    vi.useFakeTimers()
    try {
      const { rows, context } = openQueue(['photo-a'], () => Promise.reject(new RequestTimeoutError()))
      await processCheckInPhotoQueue(context)
      expect(rows.get('photo-a')).toMatchObject({ status: 'failed', nextRetryAt: expect.any(Number) })
      await vi.advanceTimersByTimeAsync(600_000)

      expect(uploadWorkshopCheckInMedia).toHaveBeenCalledTimes(3)
      expect(rows.get('photo-a')).toMatchObject({ status: 'failed', nextRetryAt: null })
    } finally {
      vi.useRealTimers()
    }
  })

  it('still retries a photo that falls due while the last try of another one is running', async () => {
    vi.useFakeTimers()
    try {
      const { rows, context } = openQueue(['photo-a', 'photo-b'], () => undefined)
      // The last try of photo-a runs from 5.2 s to 5.8 s, photo-b is due at 5.7 s.
      const durations: Record<string, number[]> = { 'photo-a': [100, 100, 600], 'photo-b': [300, 300, 300] }
      uploadWorkshopCheckInMedia.mockImplementation(async (_order, { clientUploadId }) => {
        await new Promise((resolve) => setTimeout(resolve, durations[clientUploadId].shift()))
        throw Object.assign(new Error('boom'), { status: 500 })
      })
      void processCheckInPhotoQueue(context)
      await vi.advanceTimersByTimeAsync(600_000)

      const triesOfB = uploadWorkshopCheckInMedia.mock.calls.filter((call) => call[1].clientUploadId === 'photo-b')
      expect(triesOfB).toHaveLength(3)
      expect([...rows.values()].map((row) => row.nextRetryAt)).toEqual([null, null])
    } finally {
      vi.useRealTimers()
    }
  })

  it('stops at once and says so when the check-in was completed elsewhere', async () => {
    vi.useFakeTimers()
    try {
      const { rows, context, onCompleted } = openQueue(['photo-a', 'photo-b'], refuse('CHECK_IN_COMPLETED'))
      await processCheckInPhotoQueue(context)
      await vi.advanceTimersByTimeAsync(600_000)

      expect(revisionsSent()).toEqual([4])
      expect(onCompleted).toHaveBeenCalledTimes(1)
      expect([...rows.keys()]).toEqual(['photo-a', 'photo-b'])
    } finally {
      vi.useRealTimers()
    }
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
