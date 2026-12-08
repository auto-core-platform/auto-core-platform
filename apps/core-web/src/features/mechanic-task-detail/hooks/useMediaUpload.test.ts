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

    act(() => result.current.markSent())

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

    act(() => result.current.markSent())
    expect(result.current.findingMediaIds).toEqual([])
  })

  it('sends only the new photo after an earlier send', async () => {
    const { result } = renderHook(() => useMediaUpload('task-1', ['old-1']))
    act(() => result.current.markSent())

    await act(async () => {
      await result.current.handleFileSelected(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))
    })

    expect(result.current.findingMediaIds).toEqual(['new-1'])
  })
})
