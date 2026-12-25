import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createCheckInSendTurn } from './check-in-send'
import { useCheckInPhotoRemoval } from './useCheckInPhotoRemoval'

const deleteWorkshopCheckInMedia = vi.fn()
const toastError = vi.fn()

vi.mock('@/api/workshop-check-in', () => ({
  deleteWorkshopCheckInMedia: (...args: unknown[]) => deleteWorkshopCheckInMedia(...args),
}))
vi.mock('sonner', () => ({ toast: { error: (...args: unknown[]) => toastError(...args) } }))
vi.mock('./check-in-errors', () => ({ describeWorkshopCheckInError: () => 'failed' }))

function setup(queuedUploadIds: string[], serverMediaIds: string[]) {
  const options = {
    orderId: 'order-1',
    queuedUploadIds,
    serverMedia: serverMediaIds.map((id) => ({ id })),
    removeQueuedPhoto: vi.fn().mockResolvedValue(undefined),
    flushDraft: vi.fn().mockResolvedValue(undefined),
    onDeleted: vi.fn(),
    sendTurn: createCheckInSendTurn(),
    refetchRevision: vi.fn().mockResolvedValue(7),
    onRemoved: vi.fn().mockResolvedValue(undefined),
  }
  const { result } = renderHook(() => useCheckInPhotoRemoval(options))
  return { options, remove: (id: string) => act(() => result.current.remove(id, vi.fn())), result }
}

describe('AUT-3908: useCheckInPhotoRemoval', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    deleteWorkshopCheckInMedia.mockResolvedValue({ revision: 8 })
  })

  it('removes a queued photo without a server call', async () => {
    const { options, remove } = setup(['a'], [])
    await expect(remove('a')).resolves.toBe(true)
    expect(options.removeQueuedPhoto).toHaveBeenCalledWith('a')
    expect(deleteWorkshopCheckInMedia).not.toHaveBeenCalled()
  })

  it('saves the draft, then deletes a sent photo at the latest revision', async () => {
    const { options, remove } = setup([], ['a'])
    await expect(remove('a')).resolves.toBe(true)
    expect(options.flushDraft).toHaveBeenCalled()
    expect(deleteWorkshopCheckInMedia).toHaveBeenCalledWith('order-1', 'a', 7)
    expect(options.onDeleted).toHaveBeenCalledWith('a')
    expect(options.onRemoved).toHaveBeenCalledWith('a')
  })

  it('keeps the photo and shows the error when the server delete fails', async () => {
    deleteWorkshopCheckInMedia.mockRejectedValue(new Error('boom'))
    const { options, remove } = setup([], ['a'])
    await expect(remove('a')).resolves.toBe(false)
    expect(toastError).toHaveBeenCalledWith('failed')
    expect(options.onRemoved).not.toHaveBeenCalled()
  })
})
