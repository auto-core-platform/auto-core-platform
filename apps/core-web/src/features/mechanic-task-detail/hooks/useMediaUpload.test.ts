import { act, renderHook, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as mechanicApi from '@/api/mechanic'
import { OfflineWriteError } from '@/api/offline-write-error'
import { useMediaUpload } from './useMediaUpload'

vi.mock('@/api/mechanic')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const asMock = (fn: unknown) => fn as ReturnType<typeof vi.fn>
const jpeg = (name: string) => new File(['x'], name, { type: 'image/jpeg' })
const createPolicy = vi.fn()
const saveMetadata = vi.fn()
const removeMedia = vi.fn()
const storage = vi.fn()
const serverMedia = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  let uploaded = 0
  createPolicy.mockResolvedValue({ uploadUrl: 'https://storage.test/u', formFields: {}, storageKey: 'k', storageBucket: 'b' })
  saveMetadata.mockImplementation(async () => ({ id: `new-${(uploaded += 1)}` }))
  removeMedia.mockResolvedValue(undefined)
  storage.mockResolvedValue({ ok: true })
  serverMedia.mockReturnValue({ data: undefined, isError: false, refetch: vi.fn() })
  asMock(mechanicApi.useCreateMediaUploadPolicy).mockReturnValue({ mutateAsync: createPolicy })
  asMock(mechanicApi.useSaveMediaMetadata).mockReturnValue({ mutateAsync: saveMetadata })
  asMock(mechanicApi.useRemoveTaskMedia).mockReturnValue({ mutateAsync: removeMedia })
  asMock(mechanicApi.useMechanicTaskMedia).mockImplementation(serverMedia)
  vi.stubGlobal('fetch', storage)
  URL.createObjectURL = vi.fn(() => 'blob:preview')
  URL.revokeObjectURL = vi.fn()
})

afterEach(() => vi.unstubAllGlobals())

describe('useMediaUpload attachments', () => {

  it('keeps earlier task media and adds the new upload', async () => {
    const { result } = renderHook(() => useMediaUpload('task-1', ['old-1']))

    await act(async () => {
      await result.current.handleFilesSelected([jpeg('a.jpg')])
    })

    await waitFor(() => expect(result.current.attachedMediaIds).toEqual(['old-1', 'new-1']))
  })

  it('keeps sent photos visible, marked as sent and no longer attached', async () => {
    const { result } = renderHook(() => useMediaUpload('task-1', ['old-1']))
    await act(async () => {
      await result.current.handleFilesSelected([jpeg('a.jpg')])
    })

    act(() => result.current.markSent(['old-1', 'new-1']))

    expect(result.current.attachedMediaIds).toEqual([])
    expect(result.current.tiles).toMatchObject([{ key: 'new-1', status: 'sent', url: 'blob:preview' }])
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
      await result.current.handleFilesSelected([jpeg('a.jpg')])
    })
    act(() => result.current.markSent(sentWhenTapped))

    expect(result.current.tiles).toMatchObject([{ key: 'new-1', status: 'ready' }])
    expect(result.current.findingMediaIds).toEqual(['new-1'])
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
  })

  it('sends only the new photo after an earlier send', async () => {
    const { result } = renderHook(() => useMediaUpload('task-1', ['old-1']))
    act(() => result.current.markSent(['old-1']))

    await act(async () => {
      await result.current.handleFilesSelected([jpeg('a.jpg')])
    })

    expect(result.current.findingMediaIds).toEqual(['new-1'])
  })
})

describe('useMediaUpload several photos (AUT-3208)', () => {
  it('uploads picked photos one after the other, each with its own state', async () => {
    let releaseFirst: (value: { ok: boolean }) => void = () => {}
    storage.mockImplementationOnce(() => new Promise((resolve) => (releaseFirst = resolve)))
    const { result } = renderHook(() => useMediaUpload('task-1'))

    let batch: Promise<void> = Promise.resolve()
    await act(async () => {
      batch = result.current.handleFilesSelected([jpeg('a.jpg'), jpeg('b.jpg')])
    })
    expect(result.current.tiles.map((tile) => [tile.name, tile.status])).toEqual([
      ['a.jpg', 'uploading'],
      ['b.jpg', 'waiting'],
    ])
    expect(result.current.unfinished).toBe(true)

    await act(async () => {
      releaseFirst({ ok: true })
      await batch
    })
    expect(result.current.tiles.map((tile) => tile.status)).toEqual(['ready', 'ready'])
    expect(result.current.attachedMediaIds).toEqual(['new-1', 'new-2'])
    expect(result.current.unfinished).toBe(false)
  })

  it('keeps a failed photo and sends it again without a new file pick', async () => {
    storage.mockResolvedValueOnce({ ok: false, status: 500, statusText: 'x' })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = renderHook(() => useMediaUpload('task-1'))

    await act(async () => {
      await result.current.handleFilesSelected([jpeg('a.jpg')])
    })
    expect(result.current.uploadState).toBe('error')
    expect(result.current.tiles).toMatchObject([{ name: 'a.jpg', status: 'failed' }])
    expect(result.current.attachedMediaIds).toEqual([])

    await act(async () => {
      result.current.retryUpload(result.current.tiles[0].key)
    })
    await waitFor(() => expect(result.current.attachedMediaIds).toEqual(['new-1']))
    expect(createPolicy).toHaveBeenCalledTimes(2)
  })

  it('drops a waiting photo before it is uploaded', async () => {
    let releaseFirst: (value: { ok: boolean }) => void = () => {}
    storage.mockImplementationOnce(() => new Promise((resolve) => (releaseFirst = resolve)))
    const { result } = renderHook(() => useMediaUpload('task-1'))
    let batch: Promise<void> = Promise.resolve()
    await act(async () => {
      batch = result.current.handleFilesSelected([jpeg('a.jpg'), jpeg('b.jpg')])
    })

    await act(async () => {
      await result.current.removeMedia(result.current.tiles[1].key)
    })
    await act(async () => {
      releaseFirst({ ok: true })
      await batch
    })

    expect(createPolicy).toHaveBeenCalledTimes(1)
    expect(removeMedia).not.toHaveBeenCalled()
    expect(result.current.tiles).toHaveLength(1)
  })

  it('removes a stored unsent photo on the server and from the next finding', async () => {
    const { result } = renderHook(() => useMediaUpload('task-1', ['old-1', 'old-2']))

    await act(async () => {
      await result.current.removeMedia('old-1')
    })

    expect(removeMedia).toHaveBeenCalledWith({ taskId: 'task-1', mediaId: 'old-1' })
    expect(result.current.findingMediaIds).toEqual(['old-2'])
  })

  it('keeps the photo when the server refuses to remove it', async () => {
    removeMedia.mockRejectedValue(new Error('already sent'))
    const { result } = renderHook(() => useMediaUpload('task-1', ['old-1']))

    await act(async () => {
      await result.current.removeMedia('old-1')
    })

    expect(toast.error).toHaveBeenCalled()
    expect(result.current.attachedMediaIds).toEqual(['old-1'])
  })

  it('shows stored photos after a reload, including sent ones', () => {
    serverMedia.mockReturnValue({
      data: [
        { id: 'sent-1', mimeType: 'image/jpeg', url: 'https://signed/1', sent: true },
        { id: 'old-1', mimeType: 'video/mp4', url: 'https://signed/2', sent: false },
      ],
      isError: false,
      refetch: vi.fn(),
    })

    const { result } = renderHook(() => useMediaUpload('task-1', ['old-1'], ['sent-1']))

    expect(serverMedia).toHaveBeenLastCalledWith('task-1', ['old-1', 'sent-1'])
    expect(result.current.tiles).toMatchObject([
      { key: 'sent-1', status: 'sent', url: 'https://signed/1', isVideo: false },
      { key: 'old-1', status: 'ready', isVideo: true },
    ])
  })

  it('shrinks a large photo before it is sent', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 4096, height: 3072, close: vi.fn() }))
    const context = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue({ drawImage: vi.fn() } as never)
    const toBlob = vi
      .spyOn(HTMLCanvasElement.prototype, 'toBlob')
      .mockImplementation((done) => done(new Blob(['small'], { type: 'image/jpeg' })))
    const { result } = renderHook(() => useMediaUpload('task-1'))

    await act(async () => {
      await result.current.handleFilesSelected([new File(['a much larger original'], 'big.png', { type: 'image/png' })])
    })

    expect(createPolicy).toHaveBeenCalledWith({
      taskId: 'task-1',
      payload: { mimeType: 'image/jpeg', sizeBytes: 5, filename: 'big.jpg' },
    })
    context.mockRestore()
    toBlob.mockRestore()
  })

  it('refuses a HEIC file and uploads the others', async () => {
    const { result } = renderHook(() => useMediaUpload('task-1'))

    await act(async () => {
      await result.current.handleFilesSelected([new File(['x'], 'a.heic', { type: 'image/heic' }), jpeg('b.jpg')])
    })

    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(createPolicy).toHaveBeenCalledTimes(1)
  })
})

describe('useMediaUpload without network (AUT-3198)', () => {
  const photo = new File(['x'], 'a.jpg', { type: 'image/jpeg' })
  const policy = { uploadUrl: 'https://storage.test/u', formFields: {}, storageKey: 'k', storageBucket: 'b' }


  it('keeps the photo waiting and sends it once the connection is back', async () => {
    createPolicy.mockRejectedValueOnce(new OfflineWriteError('offline')).mockResolvedValue(policy)
    const { result } = renderHook(() => useMediaUpload('task-1'))

    await act(() => result.current.handleFilesSelected([photo]))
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
    storage.mockRejectedValue(new TypeError('Failed to fetch'))
    const { result } = renderHook(() => useMediaUpload('task-1'))

    await act(() => result.current.handleFilesSelected([photo]))
    await act(async () => void window.dispatchEvent(new Event('online')))

    expect(result.current.waitingCount).toBe(1)
    expect(createPolicy).toHaveBeenCalledTimes(2)
  })

  it('drops a waiting photo with an error when the server refuses it', async () => {
    createPolicy.mockRejectedValueOnce(new OfflineWriteError('offline')).mockRejectedValue(new Error('refused'))
    const { result } = renderHook(() => useMediaUpload('task-1'))
    await act(() => result.current.handleFilesSelected([photo]))

    await act(async () => void window.dispatchEvent(new Event('online')))

    await waitFor(() => expect(result.current.waitingCount).toBe(0))
    expect(result.current.uploadState).toBe('error')
    expect(toast.error).toHaveBeenCalledTimes(1)
  })
})
