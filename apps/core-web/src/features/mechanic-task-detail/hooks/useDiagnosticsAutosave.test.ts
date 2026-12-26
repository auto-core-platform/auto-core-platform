import { act, renderHook } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as mechanicApi from '@/api/mechanic'
import { DIAGNOSTICS_AUTOSAVE_DEBOUNCE_MS, useDiagnosticsAutosave } from './useDiagnosticsAutosave'
import { NOTES_SAVE_RETRY_MS } from './useNotesAutoFlush'

vi.mock('@/api/mechanic')

const TASK_ID = '22222222-2222-2222-2222-222222222222'

const asMock = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as ReturnType<typeof vi.fn>

describe('useDiagnosticsAutosave', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    asMock(mechanicApi.useSaveDiagnostics).mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ taskId: TASK_ID, mechanicNotes: null }),
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('seeds notes from the initial value once the task is available', () => {
    const { result } = renderHook(() =>
      useDiagnosticsAutosave({ taskId: TASK_ID, initialNotes: 'Pads worn' }),
    )

    expect(result.current.notesValue).toBe('Pads worn')
    expect(result.current.saveState).toBe('idle')
  })

  it('treats a missing initial note as an empty string', () => {
    const { result } = renderHook(() =>
      useDiagnosticsAutosave({ taskId: TASK_ID, initialNotes: null }),
    )

    expect(result.current.notesValue).toBe('')
  })

  it('sets saveState to saving immediately and does not save before 750ms', () => {
    const mutateAsync = vi.fn().mockResolvedValue({ taskId: TASK_ID })
    asMock(mechanicApi.useSaveDiagnostics).mockReturnValue({ mutateAsync })

    const { result } = renderHook(() =>
      useDiagnosticsAutosave({ taskId: TASK_ID, initialNotes: '' }),
    )

    act(() => {
      result.current.handleNotesChange('Front pads worn.')
    })

    expect(result.current.saveState).toBe('saving')
    expect(result.current.notesValue).toBe('Front pads worn.')
    expect(mutateAsync).not.toHaveBeenCalled()

    act(() => {
      vi.advanceTimersByTime(DIAGNOSTICS_AUTOSAVE_DEBOUNCE_MS - 1)
    })

    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('saves mechanic notes after the 750ms debounce', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ taskId: TASK_ID, mechanicNotes: 'Oil dark.' })
    asMock(mechanicApi.useSaveDiagnostics).mockReturnValue({ mutateAsync })

    const { result } = renderHook(() =>
      useDiagnosticsAutosave({ taskId: TASK_ID, initialNotes: '' }),
    )

    act(() => {
      result.current.handleNotesChange('Oil dark.')
    })

    await act(async () => {
      await vi.runAllTimersAsync()
    })

    expect(mutateAsync).toHaveBeenCalledTimes(1)
    expect(mutateAsync).toHaveBeenCalledWith({
      taskId: TASK_ID,
      payload: { mechanicNotes: 'Oil dark.', expectedMechanicNotes: '' },
    })
    expect(result.current.saveState).toBe('saved')
  })

  it('debounces rapid keystrokes and only saves the last value', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ taskId: TASK_ID })
    asMock(mechanicApi.useSaveDiagnostics).mockReturnValue({ mutateAsync })

    const { result } = renderHook(() =>
      useDiagnosticsAutosave({ taskId: TASK_ID, initialNotes: '' }),
    )

    act(() => {
      result.current.handleNotesChange('F')
    })
    act(() => {
      vi.advanceTimersByTime(200)
    })
    act(() => {
      result.current.handleNotesChange('Fi')
    })
    act(() => {
      vi.advanceTimersByTime(200)
    })
    act(() => {
      result.current.handleNotesChange('Final.')
    })

    expect(mutateAsync).not.toHaveBeenCalled()

    await act(async () => {
      await vi.runAllTimersAsync()
    })

    expect(mutateAsync).toHaveBeenCalledTimes(1)
    expect(mutateAsync).toHaveBeenCalledWith({
      taskId: TASK_ID,
      payload: { mechanicNotes: 'Final.', expectedMechanicNotes: '' },
    })
  })

  it('sets saveState to error when the mutation fails', async () => {
    const mutateAsync = vi.fn().mockRejectedValue(new Error('network'))
    asMock(mechanicApi.useSaveDiagnostics).mockReturnValue({ mutateAsync })

    const { result } = renderHook(() =>
      useDiagnosticsAutosave({ taskId: TASK_ID, initialNotes: '' }),
    )

    act(() => {
      result.current.handleNotesChange('Will fail')
    })

    await act(async () => {
      await vi.runAllTimersAsync()
    })

    expect(result.current.saveState).toBe('error')
  })

  it('resets notes when the task id changes', () => {
    const { result, rerender } = renderHook(
      ({ taskId, initialNotes }: { taskId: string; initialNotes: string }) =>
        useDiagnosticsAutosave({ taskId, initialNotes }),
      { initialProps: { taskId: TASK_ID, initialNotes: 'Task A notes' } },
    )

    expect(result.current.notesValue).toBe('Task A notes')

    rerender({ taskId: 'task-b', initialNotes: 'Task B notes' })

    expect(result.current.notesValue).toBe('Task B notes')
  })

  it('cancelPendingSave prevents a queued autosave from firing', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ taskId: TASK_ID })
    asMock(mechanicApi.useSaveDiagnostics).mockReturnValue({ mutateAsync })

    const { result } = renderHook(() =>
      useDiagnosticsAutosave({ taskId: TASK_ID, initialNotes: '' }),
    )

    act(() => {
      result.current.handleNotesChange('Should not save')
    })
    act(() => {
      result.current.cancelPendingSave()
    })

    await act(async () => {
      await vi.runAllTimersAsync()
    })

    expect(mutateAsync).not.toHaveBeenCalled()
  })
})

describe('useDiagnosticsAutosave: open notes are not lost (AUT-3187)', () => {
  const mutateAsync = vi.fn()

  beforeEach(() => {
    vi.useFakeTimers()
    mutateAsync.mockReset().mockResolvedValue({ taskId: TASK_ID })
    asMock(mechanicApi.useSaveDiagnostics).mockReturnValue({ mutateAsync })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const render = () => renderHook(() => useDiagnosticsAutosave({ taskId: TASK_ID, initialNotes: '' }))
  const saved = (mechanicNotes: string, expectedMechanicNotes = '') => ({
    taskId: TASK_ID,
    payload: { mechanicNotes, expectedMechanicNotes },
  })
  const elapse = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
  const offline = () => Object.assign(new Error('offline'), { name: 'ClientValidationError' })

  it('flush saves text typed just before, without waiting for the debounce', async () => {
    const { result } = render()
    act(() => result.current.handleNotesChange('Brake line rusty'))

    let ok = false
    await act(async () => {
      ok = await result.current.flushPendingNotes()
    })

    expect(ok).toBe(true)
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith(saved('Brake line rusty'))
    expect(result.current.saveState).toBe('saved')
    await elapse(DIAGNOSTICS_AUTOSAVE_DEBOUNCE_MS)
    expect(mutateAsync).toHaveBeenCalledTimes(1)
  })

  it('never wipes the server notes when the effects run twice on mount', async () => {
    renderHook(() => useDiagnosticsAutosave({ taskId: TASK_ID, initialNotes: 'On the server' }), {
      wrapper: StrictMode,
    })

    await elapse(NOTES_SAVE_RETRY_MS)

    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('flush without a change sends nothing', async () => {
    const { result } = render()

    await act(async () => {
      expect(await result.current.flushPendingNotes()).toBe(true)
    })

    expect(mutateAsync).not.toHaveBeenCalled()
    expect(result.current.saveState).toBe('idle')
  })

  it('flush reports a failure and keeps the text', async () => {
    mutateAsync.mockRejectedValue(offline())
    const { result } = render()
    act(() => result.current.handleNotesChange('Keep me'))

    await act(async () => {
      expect(await result.current.flushPendingNotes()).toBe(false)
    })

    expect(result.current.notesValue).toBe('Keep me')
    expect(result.current.saveState).toBe('error')
  })

  it('a newer text is only sent after the running save has answered', async () => {
    let finishFirst: () => void = () => undefined
    mutateAsync.mockImplementationOnce(() => new Promise<void>((resolve) => (finishFirst = resolve)))
    const { result } = render()
    act(() => result.current.handleNotesChange('A'))
    await elapse(DIAGNOSTICS_AUTOSAVE_DEBOUNCE_MS)
    act(() => result.current.handleNotesChange('AB'))
    await elapse(DIAGNOSTICS_AUTOSAVE_DEBOUNCE_MS)

    expect(mutateAsync).toHaveBeenCalledTimes(1)
    expect(result.current.saveState).toBe('saving')

    await act(async () => finishFirst())

    expect(mutateAsync).toHaveBeenLastCalledWith(saved('AB', 'A'))
    expect(result.current.saveState).toBe('saved')
  })

  it('retries by itself after a lost connection, although no online event fires', async () => {
    mutateAsync.mockRejectedValueOnce(offline())
    const { result } = render()
    act(() => result.current.handleNotesChange('Retry me'))
    await elapse(DIAGNOSTICS_AUTOSAVE_DEBOUNCE_MS)
    expect(result.current.saveState).toBe('error')

    await elapse(NOTES_SAVE_RETRY_MS)

    expect(mutateAsync).toHaveBeenCalledTimes(2)
    expect(result.current.saveState).toBe('saved')
  })

  it('retries at once when the browser comes back online', async () => {
    mutateAsync.mockRejectedValueOnce(offline())
    const { result } = render()
    act(() => result.current.handleNotesChange('Back online'))
    await elapse(DIAGNOSTICS_AUTOSAVE_DEBOUNCE_MS)

    await act(async () => void window.dispatchEvent(new Event('online')))

    expect(mutateAsync).toHaveBeenCalledTimes(2)
    expect(result.current.saveState).toBe('saved')
  })

  it('does not repeat a save the server refused', async () => {
    mutateAsync.mockRejectedValue({ response: { status: 403 } })
    const { result } = render()
    act(() => result.current.handleNotesChange('Refused'))
    await elapse(DIAGNOSTICS_AUTOSAVE_DEBOUNCE_MS)

    await elapse(NOTES_SAVE_RETRY_MS * 3)

    expect(mutateAsync).toHaveBeenCalledTimes(1)
    expect(result.current.saveState).toBe('error')
  })

  it.each([
    ['leaving the route', (unmount: () => void) => unmount()],
    ['closing the tab', () => window.dispatchEvent(new Event('pagehide'))],
    [
      'sending the app to the background',
      () => {
        vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
        document.dispatchEvent(new Event('visibilitychange'))
      },
    ],
  ])('saves at once when %s', async (_name, leave) => {
    const { result, unmount } = render()
    act(() => result.current.handleNotesChange('Leaving'))

    await act(async () => void leave(unmount))

    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith(saved('Leaving'))
  })
})

describe('useDiagnosticsAutosave: notes changed elsewhere (AUT-4382)', () => {
  const mutateAsync = vi.fn()
  const fetchLatest = vi.fn()
  const stale = () => Object.assign(new Error('stale'), { status: 409, data: { code: 'WORKSHOP_TASK_NOTES_STALE' } })
  const payload = (mechanicNotes: string, expectedMechanicNotes: string) => ({
    taskId: TASK_ID,
    payload: { mechanicNotes, expectedMechanicNotes },
  })
  const elapse = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

  beforeEach(() => {
    vi.useFakeTimers()
    mutateAsync.mockReset().mockResolvedValue({ taskId: TASK_ID })
    fetchLatest.mockReset().mockResolvedValue('From the office')
    asMock(mechanicApi.useSaveDiagnostics).mockReturnValue({ mutateAsync })
    asMock(mechanicApi.useFetchLatestMechanicNotes).mockReturnValue(fetchLatest)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  async function refused(initialNotes = 'Start') {
    mutateAsync.mockRejectedValueOnce(stale())
    const hook = renderHook(() => useDiagnosticsAutosave({ taskId: TASK_ID, initialNotes }))
    act(() => hook.result.current.handleNotesChange(`${initialNotes} and mine`))
    await elapse(DIAGNOSTICS_AUTOSAVE_DEBOUNCE_MS)
    return hook
  }

  it('keeps the typed text next to the newer notes and does not retry by itself', async () => {
    const { result } = await refused()

    await elapse(NOTES_SAVE_RETRY_MS * 3)

    expect(result.current.notesValue).toBe('Start and mine')
    expect(result.current.notesConflict).toEqual({ base: 'Start', theirs: 'From the office' })
    expect(result.current.saveState).toBe('error')
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith(payload('Start and mine', 'Start'))
  })

  it('saves the chosen text on top of the newer notes', async () => {
    const { result } = await refused()

    await act(async () => result.current.resolveConflict('both'))

    expect(mutateAsync).toHaveBeenLastCalledWith(payload('both', 'From the office'))
    expect(result.current.notesValue).toBe('both')
    expect(result.current.notesConflict).toBeNull()
    expect(result.current.saveState).toBe('saved')
  })

  it('takes over the newer notes when the own text is discarded', async () => {
    const { result } = await refused()

    await act(async () => result.current.resolveConflict(undefined))

    expect(result.current.notesValue).toBe('From the office')
    expect(result.current.saveState).toBe('idle')
    expect(mutateAsync).toHaveBeenCalledTimes(1)
  })

  it('takes the newer notes without a question when nothing was typed', async () => {
    mutateAsync.mockRejectedValueOnce(stale())
    const { result } = renderHook(() => useDiagnosticsAutosave({ taskId: TASK_ID, initialNotes: 'Start' }))

    await act(async () => {
      await expect(result.current.flushAndSaveNotes()).rejects.toThrow('stale')
    })

    expect(result.current.notesValue).toBe('From the office')
    expect(result.current.notesConflict).toBeNull()
    expect(result.current.saveState).toBe('idle')
  })

  /** A save that stays open until the test refuses it. */
  function slowRefusal() {
    let refuse: () => void = () => undefined
    mutateAsync.mockImplementationOnce(() => new Promise((_resolve, reject) => (refuse = () => reject(stale()))))
    return () => act(async () => refuse())
  }
  const sentOntoNewer = () =>
    mutateAsync.mock.calls.filter(([call]) => call.payload.expectedMechanicNotes === 'From the office')

  it.each([
    ['is still waiting for the debounce', 0],
    ['is already queued', DIAGNOSTICS_AUTOSAVE_DEBOUNCE_MS],
  ])('never sends undone text onto the newer notes when it %s', async (_name, wait) => {
    const refuseFirst = slowRefusal()
    const { result } = renderHook(() => useDiagnosticsAutosave({ taskId: TASK_ID, initialNotes: 'Start' }))
    act(() => result.current.handleNotesChange('Start X'))
    await elapse(DIAGNOSTICS_AUTOSAVE_DEBOUNCE_MS)
    act(() => result.current.handleNotesChange('Start'))
    await elapse(wait)

    await refuseFirst()
    await elapse(DIAGNOSTICS_AUTOSAVE_DEBOUNCE_MS)

    expect(sentOntoNewer()).toEqual([])
    expect(mutateAsync).toHaveBeenCalledTimes(1)
    expect(result.current.notesValue).toBe('From the office')
    expect(result.current.saveState).toBe('idle')
  })

  it.each([
    ['discarded', undefined],
    ['merged', 'From the office and C'],
  ])('sends no waiting text after the own one was %s', async (_name, choice) => {
    const refuseA = slowRefusal()
    const refuseB = slowRefusal()
    const { result } = renderHook(() => useDiagnosticsAutosave({ taskId: TASK_ID, initialNotes: 'Start' }))
    for (const text of ['A', 'B', 'C']) {
      act(() => result.current.handleNotesChange(text))
      await elapse(DIAGNOSTICS_AUTOSAVE_DEBOUNCE_MS)
    }
    await refuseA()
    expect(result.current.notesConflict).not.toBeNull()

    await act(async () => result.current.resolveConflict(choice))
    await refuseB()
    await elapse(DIAGNOSTICS_AUTOSAVE_DEBOUNCE_MS)

    expect(sentOntoNewer()).toEqual(choice ? [[payload(choice, 'From the office')]] : [])
    expect(mutateAsync).toHaveBeenCalledTimes(choice ? 3 : 2)
    expect(result.current.notesValue).toBe(choice ?? 'From the office')
    expect(result.current.notesConflict).toBeNull()
    expect(result.current.saveState).toBe(choice ? 'saved' : 'idle')
  })

  it('saves again without a question when the newer notes are an own save whose answer was lost', async () => {
    mutateAsync.mockRejectedValueOnce(new Error('timeout'))
    const { result } = renderHook(() => useDiagnosticsAutosave({ taskId: TASK_ID, initialNotes: '' }))
    act(() => result.current.handleNotesChange('A'))
    await elapse(DIAGNOSTICS_AUTOSAVE_DEBOUNCE_MS)
    mutateAsync.mockRejectedValueOnce(stale())
    fetchLatest.mockResolvedValue('A')

    act(() => result.current.handleNotesChange('AB'))
    await elapse(DIAGNOSTICS_AUTOSAVE_DEBOUNCE_MS)

    expect(mutateAsync).toHaveBeenLastCalledWith(payload('AB', 'A'))
    expect(result.current.notesConflict).toBeNull()
    expect(result.current.saveState).toBe('saved')
  })

  it('keeps the text and offers retry when the newer notes cannot be loaded', async () => {
    fetchLatest.mockRejectedValue(new Error('offline'))

    const { result } = await refused()

    expect(result.current.notesValue).toBe('Start and mine')
    expect(result.current.notesConflict).toBeNull()
    expect(result.current.saveState).toBe('error')
  })
})
