import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as mechanicApi from '@/api/mechanic'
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
