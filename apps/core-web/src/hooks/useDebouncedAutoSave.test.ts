import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DOCUMENT_AUTOSAVE_DEBOUNCE_MS,
  useDebouncedAutoSave,
} from './useDebouncedAutoSave'

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

type Snapshot = {
  notes: string
}

describe('useDebouncedAutoSave', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('starts with idle status by default', () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const { result } = renderHook(() =>
      useDebouncedAutoSave<Snapshot>({ enabled: true, save }),
    )

    expect(result.current.saveStatus).toBe('idle')
  })

  it('does not save when disabled', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const { result } = renderHook(() =>
      useDebouncedAutoSave<Snapshot>({ enabled: false, save }),
    )

    act(() => {
      result.current.triggerAutoSave({ notes: 'hello' })
    })

    await act(async () => {
      await vi.runAllTimersAsync()
    })

    expect(save).not.toHaveBeenCalled()
  })

  it('debounces save by 750ms', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const { result } = renderHook(() =>
      useDebouncedAutoSave<Snapshot>({ enabled: true, save }),
    )

    act(() => {
      result.current.triggerAutoSave({ notes: 'draft notes' })
    })

    expect(save).not.toHaveBeenCalled()

    act(() => {
      vi.advanceTimersByTime(DOCUMENT_AUTOSAVE_DEBOUNCE_MS - 1)
    })
    expect(save).not.toHaveBeenCalled()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })

    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith(
      { notes: 'draft notes' },
      expect.any(AbortSignal),
    )
    expect(result.current.saveStatus).toBe('saved')
  })

  it('collapses rapid edits into a single save of the latest snapshot', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const { result } = renderHook(() =>
      useDebouncedAutoSave<Snapshot>({ enabled: true, save }),
    )

    act(() => {
      result.current.triggerAutoSave({ notes: 'first' })
    })
    act(() => {
      vi.advanceTimersByTime(200)
    })
    act(() => {
      result.current.triggerAutoSave({ notes: 'second' })
    })

    await act(async () => {
      await vi.runAllTimersAsync()
    })

    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith({ notes: 'second' }, expect.any(AbortSignal))
  })

  it('saves immediately when requested', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const { result } = renderHook(() =>
      useDebouncedAutoSave<Snapshot>({ enabled: true, save }),
    )

    act(() => {
      result.current.triggerAutoSave({ notes: 'now' }, { immediate: true })
    })

    await act(async () => {
      await Promise.resolve()
    })

    expect(save).toHaveBeenCalledTimes(1)
    expect(result.current.saveStatus).toBe('saved')
  })

  it('returns a promise that resolves after an immediate save finishes', async () => {
    let resolveSave: (() => void) | undefined
    const save = vi.fn().mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve
        }),
    )
    const { result } = renderHook(() =>
      useDebouncedAutoSave<Snapshot>({ enabled: true, save }),
    )

    let saveFinished = false
    let flushPromise: Promise<void> | undefined
    act(() => {
      flushPromise = result.current.triggerAutoSave(
        { notes: 'now' },
        { immediate: true },
      )
      void flushPromise?.then(() => {
        saveFinished = true
      })
    })

    await act(async () => {
      await Promise.resolve()
    })

    expect(save).toHaveBeenCalledTimes(1)
    expect(saveFinished).toBe(false)

    await act(async () => {
      resolveSave?.()
      await flushPromise
    })

    expect(saveFinished).toBe(true)
  })

  it('skips save when shouldSave returns false', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const { result } = renderHook(() =>
      useDebouncedAutoSave<Snapshot>({
        enabled: true,
        save,
        shouldSave: (snapshot) => snapshot.notes.trim().length > 0,
      }),
    )

    act(() => {
      result.current.triggerAutoSave({ notes: '   ' }, { immediate: true })
    })

    await act(async () => {
      await vi.runAllTimersAsync()
    })

    expect(save).not.toHaveBeenCalled()
  })

  it('sets saveStatus to error when save rejects a non-abort error', async () => {
    const save = vi.fn().mockRejectedValue(new Error('offline'))
    const { result } = renderHook(() =>
      useDebouncedAutoSave<Snapshot>({ enabled: true, save }),
    )

    act(() => {
      result.current.triggerAutoSave({ notes: 'notes' }, { immediate: true })
    })

    await act(async () => {
      await Promise.resolve()
    })

    expect(result.current.saveStatus).toBe('error')
  })

  it('markIdle sets saveStatus to idle', async () => {
    const save = vi.fn().mockRejectedValue(new Error('offline'))
    const { result } = renderHook(() =>
      useDebouncedAutoSave<Snapshot>({ enabled: true, save }),
    )

    act(() => {
      result.current.triggerAutoSave({ notes: 'notes' }, { immediate: true })
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(result.current.saveStatus).toBe('error')

    act(() => {
      result.current.markIdle()
    })
    expect(result.current.saveStatus).toBe('idle')
  })

  it('markSaved sets saveStatus to saved after an external save succeeds', async () => {
    const save = vi.fn().mockRejectedValue(new Error('offline'))
    const { result } = renderHook(() =>
      useDebouncedAutoSave<Snapshot>({ enabled: true, save }),
    )

    act(() => {
      result.current.triggerAutoSave({ notes: 'notes' }, { immediate: true })
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(result.current.saveStatus).toBe('error')

    act(() => {
      result.current.markSaved()
    })
    expect(result.current.saveStatus).toBe('saved')
  })

  it('keeps the invalid status when a save that was already running finishes', async () => {
    let finish: () => void = () => undefined
    const save = vi.fn().mockReturnValue(new Promise<void>((resolve) => (finish = resolve)))
    const { result } = renderHook(() => useDebouncedAutoSave<Snapshot>({ save }))

    await act(async () => {
      void result.current.triggerAutoSave({ notes: 'a' }, { immediate: true })
    })
    expect(result.current.saveStatus).toBe('saving')

    act(() => result.current.markInvalid())
    expect(result.current.saveStatus).toBe('invalid')

    await act(async () => {
      finish()
    })
    expect(result.current.saveStatus).toBe('invalid')
  })
})

describe('useDebouncedAutoSave error toast', () => {
  it.each([
    [
      '400 names the fields instead of the connection hint',
      Object.assign(new Error('x'), {
        status: 400,
        data: { statusCode: 400, code: 'HTTP_400', message: ['items.0.taxRate must not be greater than 100'] },
      }),
      /items\.0\.taxRate/,
    ],
    ['a network error keeps the connection hint', new TypeError('Failed to fetch'), /Internetverbindung|internet connection/],
  ])('%s', async (_name, error, expected) => {
    const { toast } = await import('sonner')
    vi.mocked(toast.error).mockClear()
    const save = vi.fn().mockRejectedValue(error)
    const { result } = renderHook(() => useDebouncedAutoSave<Snapshot>({ save }))
    await act(async () => {
      await result.current.triggerAutoSave({ notes: 'a' }, { immediate: true })
    })
    const [, options] = vi.mocked(toast.error).mock.calls[0]
    expect(options?.description).toMatch(expected)
  })

  describe('flush (AUT-2641)', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it('saves a waiting change at once, without waiting for the debounce', async () => {
      const save = vi.fn().mockResolvedValue(undefined)
      const { result } = renderHook(() => useDebouncedAutoSave<Snapshot>({ enabled: true, save }))

      act(() => {
        void result.current.triggerAutoSave({ notes: 'typed' })
      })
      let ok = false
      await act(async () => {
        ok = await result.current.flush()
      })

      expect(ok).toBe(true)
      expect(save).toHaveBeenCalledTimes(1)
      expect(save.mock.calls[0][0]).toEqual({ notes: 'typed' })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DOCUMENT_AUTOSAVE_DEBOUNCE_MS * 2)
      })
      expect(save).toHaveBeenCalledTimes(1)
    })

    it('waits for the running save instead of starting a second one', async () => {
      let release: () => void = () => undefined
      const save = vi.fn(() => new Promise<void>((resolve) => { release = resolve }))
      const { result } = renderHook(() => useDebouncedAutoSave<Snapshot>({ enabled: true, save }))

      act(() => {
        void result.current.triggerAutoSave({ notes: 'a' })
      })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DOCUMENT_AUTOSAVE_DEBOUNCE_MS)
      })
      let settled = false
      let flushed: Promise<boolean> = Promise.resolve(false)
      act(() => {
        flushed = result.current.flush().then((ok) => { settled = true; return ok })
      })
      expect(settled).toBe(false)
      await act(async () => {
        release()
        await flushed
      })

      expect(await flushed).toBe(true)
      expect(save).toHaveBeenCalledTimes(1)
    })

    it('resolves false when the save fails', async () => {
      const save = vi.fn().mockRejectedValue(new Error('boom'))
      const onError = vi.fn()
      const { result } = renderHook(() => useDebouncedAutoSave<Snapshot>({ enabled: true, save, onError }))

      act(() => {
        void result.current.triggerAutoSave({ notes: 'x' })
      })
      let ok = true
      await act(async () => {
        ok = await result.current.flush()
      })

      expect(ok).toBe(false)
      expect(result.current.saveStatus).toBe('error')
    })

    it('resolves false for input that is not saveable', async () => {
      const save = vi.fn().mockResolvedValue(undefined)
      const { result } = renderHook(() =>
        useDebouncedAutoSave<Snapshot>({ enabled: true, save, shouldSave: () => false }),
      )

      act(() => {
        void result.current.triggerAutoSave({ notes: '' })
      })
      let ok = true
      await act(async () => {
        ok = await result.current.flush()
      })

      expect(ok).toBe(false)
      expect(save).not.toHaveBeenCalled()
    })

    it('resolves true when nothing is waiting', async () => {
      const save = vi.fn().mockResolvedValue(undefined)
      const { result } = renderHook(() => useDebouncedAutoSave<Snapshot>({ enabled: true, save }))
      let ok = false
      await act(async () => {
        ok = await result.current.flush()
      })
      expect(ok).toBe(true)
    })
  })
})
