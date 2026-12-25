import { act, renderHook } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOCUMENT_AUTOSAVE_DEBOUNCE_MS, useDebouncedAutoSave } from './useDebouncedAutoSave'

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

type Options = Parameters<typeof useDebouncedAutoSave<string>>[0]

const render = (options: Partial<Options> & Pick<Options, 'save'>) =>
  renderHook(() => useDebouncedAutoSave<string>(options))

const tabCloseIsHeld = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))

const settle = () => act(() => vi.advanceTimersByTimeAsync(DOCUMENT_AUTOSAVE_DEBOUNCE_MS))

describe('useDebouncedAutoSave on leave', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.mocked(toast.error).mockClear()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('saves the waiting change once when the page is left before the debounce', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const { result, unmount } = render({ save })
    act(() => void result.current.triggerAutoSave('33'))

    unmount()
    await settle()

    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0][0]).toBe('33')
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('lets a running save finish and sends the newer change after it', async () => {
    let finishFirst = () => {}
    const signals: AbortSignal[] = []
    const save = vi.fn((_: string, signal: AbortSignal) => {
      signals.push(signal)
      return signals.length === 1 ? new Promise<void>((resolve) => (finishFirst = resolve)) : Promise.resolve()
    })
    const { result, unmount } = render({ save })
    act(() => void result.current.triggerAutoSave('20', { immediate: true }))
    act(() => void result.current.triggerAutoSave('33'))

    unmount()

    expect(signals[0].aborted).toBe(false)
    expect(save).toHaveBeenCalledTimes(1)
    await act(async () => finishFirst())
    expect(save).toHaveBeenLastCalledWith('33', expect.anything())
  })

  it('reports a failed save with a link back to the page it was made on', async () => {
    window.history.replaceState(null, '', '/sales/invoices/inv-1/edit')
    const save = vi.fn().mockRejectedValue(new Error('boom'))
    const onError = vi.fn()
    const { result, unmount } = render({ save, onError })
    act(() => void result.current.triggerAutoSave('33'))

    window.history.replaceState(null, '', '/sales/invoices')
    unmount()
    await settle()

    expect(onError).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledTimes(1)
    const assign = vi.fn()
    vi.stubGlobal('location', { assign })
    const options = vi.mocked(toast.error).mock.calls[0][1] as unknown as { action: { onClick: () => void } }
    options.action.onClick()
    expect(assign).toHaveBeenCalledWith('/sales/invoices/inv-1/edit')
  })

  it('reports a failed save on leave without sending it again, as the data may have moved on', async () => {
    const save = vi.fn().mockRejectedValue(new Error('offline'))
    const { result, unmount } = render({ save, onError: vi.fn() })
    act(() => void result.current.triggerAutoSave('33'))
    await settle()
    expect(tabCloseIsHeld()).toBe(true)

    unmount()
    await settle()

    expect(save).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledTimes(1)
  })

  it('sends a waiting change through the save of the record it was made on', async () => {
    const saveA = vi.fn().mockResolvedValue(undefined)
    const saveB = vi.fn().mockResolvedValue(undefined)
    const { result, rerender, unmount } = renderHook(({ save }) => useDebouncedAutoSave<string>({ save }), {
      initialProps: { save: saveA },
    })
    act(() => void result.current.triggerAutoSave('33'))

    rerender({ save: saveB })
    unmount()
    await settle()

    expect(saveA).toHaveBeenCalledTimes(1)
    expect(saveB).not.toHaveBeenCalled()
  })

  it.each([
    ['a failed', true],
    ['a waiting', false],
  ])('neither sends nor reports %s change that another save has stored', async (_, fails) => {
    const save = vi.fn().mockRejectedValue(new Error('offline'))
    const { result, unmount } = render({ save, onError: vi.fn() })
    act(() => void result.current.triggerAutoSave('33'))
    if (fails) await settle()

    act(() => result.current.coverUnsaved()())
    unmount()
    await settle()

    expect(save).toHaveBeenCalledTimes(fails ? 1 : 0)
    expect(toast.error).not.toHaveBeenCalled()
    expect(result.current.saveStatus).toBe(fails ? 'saved' : 'idle')
  })

  it('keeps a change made after the other save started', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const { result, unmount } = render({ save })
    act(() => void result.current.triggerAutoSave('33'))
    let covered = () => {}
    act(() => void (covered = result.current.coverUnsaved()))
    act(() => void result.current.triggerAutoSave('44'))

    act(() => covered())
    unmount()

    expect(save).toHaveBeenCalledWith('44', expect.anything())
  })

  it('reports invalid input instead of saving it', async () => {
    const save = vi.fn()
    const { result, unmount } = render({ save })
    act(() => void result.current.triggerAutoSave('33'))
    act(() => result.current.markInvalid())
    expect(tabCloseIsHeld()).toBe(true)

    unmount()
    await settle()

    expect(save).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledTimes(1)
  })

  it('holds the tab open while a change is unsaved, and not before or after', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const { result } = render({ save })
    expect(tabCloseIsHeld()).toBe(false)

    act(() => void result.current.triggerAutoSave('33'))
    expect(tabCloseIsHeld()).toBe(true)

    await settle()
    expect(tabCloseIsHeld()).toBe(false)
  })

  it.each([
    ['the change was discarded', {}, true],
    ['the component saves on leave itself', { saveOnLeave: false }, false],
  ])('saves nothing on leave when %s', async (_, options, discard) => {
    const save = vi.fn()
    const { result, unmount } = render({ save, ...options })
    act(() => void result.current.triggerAutoSave('33'))
    if (discard) act(() => result.current.clearPendingSave())
    expect(tabCloseIsHeld()).toBe(false)

    unmount()
    await settle()

    expect(save).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
  })
})
