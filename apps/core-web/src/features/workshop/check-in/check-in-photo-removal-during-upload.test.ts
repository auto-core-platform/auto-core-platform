import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  processCheckInPhotoQueue,
  removeQueuedCheckInPhoto,
  resetCheckInPhotoQueueProcessorLocks,
} from './check-in-offline-photo-queue'
import { createCheckInSendTurn } from './check-in-send'
import { useCheckInPhotoRemoval } from './useCheckInPhotoRemoval'

/** A server that refuses a stale `expected_revision`, like the real one. */
const server = { revision: 1, photos: new Set<string>(), conflicts: 0 }
let releaseUpload: () => void = () => undefined
let uploadStarted: Promise<void> = Promise.resolve()

function bump(expectedRevision: number) {
  if (expectedRevision !== server.revision) {
    server.conflicts += 1
    throw Object.assign(new Error('stale'), { status: 409, code: 'CHECK_IN_CONFLICT' })
  }
  server.revision += 1
}

const upload = vi.fn()
vi.mock('@/api/workshop-check-in', () => ({
  uploadWorkshopCheckInMedia: (...args: unknown[]) => upload(...args),
  deleteWorkshopCheckInMedia: async (_orderId: string, mediaId: string, expectedRevision: number) => {
    bump(expectedRevision)
    server.photos.delete(mediaId)
    return { revision: server.revision }
  },
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
vi.mock('./check-in-errors', () => ({ describeWorkshopCheckInError: () => 'failed' }))

const queue = new Map<string, Record<string, unknown>>()
vi.mock('./check-in-offline-store', () => ({
  listQueuedPhotosForScope: async () => [...queue.values()],
  upsertQueuedPhoto: async (photo: { clientUploadId: string }) => void queue.set(photo.clientUploadId, photo),
  deleteQueuedPhoto: async (id: string) => void queue.delete(id),
  clearPhotoQueueRetryDelays: vi.fn(),
}))

const queued = (clientUploadId: string, createdAt: number) => ({
  clientUploadId,
  fileName: `${clientUploadId}.jpg`,
  mimeType: 'image/jpeg',
  blob: new Blob(['x']),
  status: 'queued',
  attempts: 0,
  nextRetryAt: null,
  createdAt,
})

describe('AUT-3908: removing a sent photo while others upload', () => {
  beforeEach(() => {
    resetCheckInPhotoQueueProcessorLocks()
    Object.assign(server, { revision: 2, conflicts: 0, photos: new Set(['a']) })
    queue.clear()
    queue.set('b', queued('b', 1))
    queue.set('c', queued('c', 2))
    let started: () => void = () => undefined
    uploadStarted = new Promise((resolve) => { started = resolve })
    const gate = new Promise<void>((resolve) => { releaseUpload = resolve })
    upload.mockImplementation(async (_orderId, input: { clientUploadId: string; expectedRevision: number }) => {
      started()
      await gate
      bump(input.expectedRevision)
      server.photos.add(input.clientUploadId)
      return { media: { id: input.clientUploadId }, httpStatus: 201 }
    })
  })

  it('saves the draft between uploads without a conflict', async () => {
    const onUploadConflict = vi.fn()
    const screenRevision = server.revision
    const sendTurn = createCheckInSendTurn()
    const pass = processCheckInPhotoQueue({
      sendTurn,
      scope: { userId: 'u', tenantId: 't', siteId: 's', orderId: 'order-1', checkInId: 'c' },
      getExpectedRevision: () => screenRevision,
      onRevisionChange: vi.fn(),
      onRefreshRevision: async () => server.revision,
      onUploaded: vi.fn(),
      isPaused: () => false,
      onUploadConflict,
    })
    await uploadStarted
    const save = sendTurn.run(async () => {
      const from = sendTurn.revision(screenRevision)
      bump(from)
      sendTurn.noteRevision(from)
    })
    releaseUpload()
    await Promise.all([save, pass])

    expect(server.conflicts).toBe(0)
    expect(onUploadConflict).not.toHaveBeenCalled()
  })

  it('removes A and uploads B and C without a conflict', async () => {
    const onUploadConflict = vi.fn()
    // The screen's revision stays at the value of the last render, as it does between refetches.
    const screenRevision = server.revision
    const sendTurn = createCheckInSendTurn()
    const pass = processCheckInPhotoQueue({
      sendTurn,
      scope: { userId: 'u', tenantId: 't', siteId: 's', orderId: 'order-1', checkInId: 'c' },
      getExpectedRevision: () => screenRevision,
      onRevisionChange: vi.fn(),
      onRefreshRevision: async () => server.revision,
      onUploaded: vi.fn(),
      isPaused: () => false,
      onUploadConflict,
    })
    await uploadStarted
    const { result } = renderHook(() =>
      useCheckInPhotoRemoval({
        orderId: 'order-1',
        queuedUploadIds: ['b', 'c'],
        serverMedia: [{ id: 'a' }],
        removeQueuedPhoto: removeQueuedCheckInPhoto,
        flushDraft: async () => undefined,
        onDeleted: () => undefined,
        sendTurn,
        refetchRevision: async () => server.revision,
        onRemoved: async () => undefined,
      }),
    )
    await act(async () => {
      const removal = result.current.remove('a', () => undefined)
      releaseUpload()
      await Promise.all([removal, pass])
    })

    expect([...server.photos].sort()).toEqual(['b', 'c'])
    expect(server.conflicts).toBe(0)
    expect(onUploadConflict).not.toHaveBeenCalled()
    expect(queue.size).toBe(0)
  })
})
