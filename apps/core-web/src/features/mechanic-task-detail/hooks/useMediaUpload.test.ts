import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import * as mechanicApi from '@/api/mechanic'
import { OfflineWriteError } from '@/api/offline-write-error'
import { useMediaUpload } from './useMediaUpload'

vi.mock('@/api/mechanic')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const asMock = (fn: unknown) => fn as ReturnType<typeof vi.fn>

describe('useMediaUpload attachments', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    asMock(mechanicApi.useCreateMediaUploadPolicy).mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ uploadUrl: 'https://storage.test/u', formFields: {}, storageKey: 'k', storageBucket: 'b' }),
    })
    asMock(mechanicApi.useSaveMediaMetadata).mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({ id: 'new-1' }) })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }))
    URL.createObjectURL = vi.fn(() => 'blob:preview')
    URL.revokeObjectURL = vi.fn()
  })

  it('keeps earlier task media and adds the new upload', async () => {
    const { result } = renderHook(() => useMediaUpload('task-1', ['old-1']))

    await act(async () => {
      await result.current.handleFileSelected(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))
    })

    await waitFor(() => expect(result.current.attachedMediaIds).toEqual(['old-1', 'new-1']))
  })

  it('clears attachments and revokes previews once the finding was sent', async () => {
    const { result } = renderHook(() => useMediaUpload('task-1', ['old-1']))
    await act(async () => {
      await result.current.handleFileSelected(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))
    })

    act(() => result.current.markSent(['old-1', 'new-1']))

    expect(result.current.attachedMediaIds).toEqual([])
    expect(result.current.attachments).toEqual([])
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview')
  })

  it('omits the list for no media or more than 20 earlier media, and sends [] after a send', async () => {
    const many = Array.from({ length: 21 }, (_, index) => `old-${index}`)
    const { result: none } = renderHook(() => useMediaUpload('task-1'))
    expect(none.current.findingMediaIds).toBeUndefined()

    const { result } = renderHook(() => useMediaUpload('task-1', many))
    expect(result.current.findingMediaIds).toBeUndefined()

    act(() => result.current.markSent(many))
    expect(result.current.findingMediaIds).toEqual([])
  })

  it('starts without photos a finding already carries and sends [] instead of omitting the list', () => {
    const { result } = renderHook(() => useMediaUpload('task-1', [], ['sent-1']))

    expect(result.current.attachedMediaIds).toEqual([])
    expect(result.current.sentCount).toBe(1)
    expect(result.current.findingMediaIds).toEqual([])
  })

  it('keeps a photo that finished uploading after the sent ids were captured', async () => {
    const { result } = renderHook(() => useMediaUpload('task-1', ['old-1']))
    const sentWhenTapped = result.current.attachedMediaIds

    await act(async () => {
      await result.current.handleFileSelected(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))
    })
    act(() => result.current.markSent(sentWhenTapped))

    expect(result.current.attachments.map((item) => item.id)).toEqual(['new-1'])
    expect(result.current.findingMediaIds).toEqual(['new-1'])
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
  })

  it('sends only the new photo after an earlier send', async () => {
    const { result } = renderHook(() => useMediaUpload('task-1', ['old-1']))
    act(() => result.current.markSent(['old-1']))

    await act(async () => {
      await result.current.handleFileSelected(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))
    })

    expect(result.current.findingMediaIds).toEqual(['new-1'])
  })
})

describe('useMediaUpload without network (AUT-3198)', () => {
  const photo = new File(['x'], 'a.jpg', { type: 'image/jpeg' })
  const policy = { uploadUrl: 'https://storage.test/u', formFields: {}, storageKey: 'k', storageBucket: 'b' }
  const createPolicy = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    createPolicy.mockReset()
    asMock(mechanicApi.useCreateMediaUploadPolicy).mockReturnValue({ mutateAsync: createPolicy })
    asMock(mechanicApi.useSaveMediaMetadata).mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({ id: 'new-1' }) })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }))
    URL.createObjectURL = vi.fn(() => 'blob:preview')
    URL.revokeObjectURL = vi.fn()
  })

  it('keeps the photo waiting and sends it once the connection is back', async () => {
    createPolicy.mockRejectedValueOnce(new OfflineWriteError('offline')).mockResolvedValue(policy)
    const { result } = renderHook(() => useMediaUpload('task-1'))

    await act(() => result.current.handleFileSelected(photo))
    expect(result.current.waitingCount).toBe(1)
    expect(result.current.unfinished).toBe(true)
    expect(result.current.uploadState).toBe('idle')
    expect(toast.error).not.toHaveBeenCalled()

    act(() => void window.dispatchEvent(new Event('online')))

    await waitFor(() => expect(result.current.attachedMediaIds).toEqual(['new-1']))
    expect(result.current.waitingCount).toBe(0)
  })

  it('keeps it waiting while the storage upload still cannot get through', async () => {
    createPolicy.mockResolvedValue(policy)
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    const { result } = renderHook(() => useMediaUpload('task-1'))

    await act(() => result.current.handleFileSelected(photo))
    await act(async () => void window.dispatchEvent(new Event('online')))

    expect(result.current.waitingCount).toBe(1)
    expect(createPolicy).toHaveBeenCalledTimes(2)
  })

  it('drops a waiting photo with an error when the server refuses it', async () => {
    createPolicy.mockRejectedValueOnce(new OfflineWriteError('offline')).mockRejectedValue(new Error('refused'))
    const { result } = renderHook(() => useMediaUpload('task-1'))
    await act(() => result.current.handleFileSelected(photo))

    await act(async () => void window.dispatchEvent(new Event('online')))

    await waitFor(() => expect(result.current.waitingCount).toBe(0))
    expect(result.current.uploadState).toBe('error')
    expect(toast.error).toHaveBeenCalledTimes(1)
  })
})
