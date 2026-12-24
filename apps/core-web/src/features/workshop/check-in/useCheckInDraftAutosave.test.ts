// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useCheckInDraftAutosave } from './useCheckInDraftAutosave'
import { createCheckInSendTurn } from './check-in-send'
import { fetchWorkshopCheckInRecord, type CheckInDamageMarker, type WorkshopCheckIn } from '@/api/workshop-check-in'
import { toast } from 'sonner'

const mutateAsync = vi.fn()

vi.mock('@/api/workshop-check-in', () => ({
  // A colleague's save: the server holds other draft fields than this device knows.
  fetchWorkshopCheckInRecord: vi.fn(async () => ({ ...baseRecord, revision: 3, odometer: 89000 })),
  useUpdateWorkshopCheckInDraft: () => ({
    mutateAsync,
  }),
}))

vi.mock('sonner', () => ({
  toast: { error: vi.fn() },
}))

const baseRecord = {
  id: 'check-in-1',
  workshop_order_id: 'order-1',
  status: 'DRAFT' as const,
  revision: 1,
  condition_json: {
    schema_version: 1,
    tyre_season: 'UNKNOWN' as const,
    exterior_notes: '',
    interior_notes: '',
  },
  damage_markers_json: [],
  items_left: '',
  key_count: 0,
  warning_lights: [],
  odometer: 88000,
  fuel_level: 60,
  inspection_id: null,
  content_sha256: null,
  completed_at: null,
  pdf_sha256: null,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
} as unknown as WorkshopCheckIn

describe('useCheckInDraftAutosave', () => {
  it('replaces local draft with server values after CHECK_IN_CONFLICT', async () => {
    mutateAsync
      .mockRejectedValueOnce({ code: 'CHECK_IN_CONFLICT', message: 'stale' })
      .mockImplementationOnce(async () => ({
        ...baseRecord,
        revision: 3,
        odometer: 89000,
      }))

    const onRevisionConflict = vi.fn(async () => ({
      ...baseRecord,
      revision: 3,
      odometer: 89000,
    }))

    const { result, rerender } = renderHook(
      ({ record }) =>
        useCheckInDraftAutosave({
          orderId: 'order-1',
          record,
          readOnly: false,
          onRevisionConflict,
        }),
      { initialProps: { record: baseRecord } },
    )

    await waitFor(() => {
      expect(result.current.draft?.odometer).toBe(88000)
    })

    act(() => {
      result.current.patchDraft({ odometer: 88100 })
    })

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalled()
    })

    rerender({ record: { ...baseRecord, revision: 3, odometer: 89000 } })

    await waitFor(() => {
      expect(result.current.draft?.odometer).toBe(89000)
    })

    mutateAsync.mockClear()
    mutateAsync.mockResolvedValueOnce({
      ...baseRecord,
      revision: 4,
      odometer: 89000,
    })

    act(() => {
      result.current.patchDraft({ key_count: 2 })
    })

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalled()
    })

    const payload = mutateAsync.mock.calls[0][0].body
    expect(payload.odometer).toBe(89000)
    expect(payload.expected_revision).toBe(3)
  })

  it('persists locally before the server autosave request', async () => {
    let serverStarted = false
    const persistDraftLocally = vi.fn(async () => {
      expect(serverStarted).toBe(false)
    })
    mutateAsync.mockImplementation(async () => {
      serverStarted = true
      return { ...baseRecord, revision: 2, odometer: 88100 }
    })

    const { result } = renderHook(() =>
      useCheckInDraftAutosave({
        orderId: 'order-1',
        record: baseRecord,
        readOnly: false,
        persistDraftLocally,
      }),
    )

    await waitFor(() => {
      expect(result.current.draft?.odometer).toBe(88000)
    })

    act(() => {
      result.current.patchDraft({ odometer: 88100 })
    })

    persistDraftLocally.mockClear()
    serverStarted = false

    await act(async () => {
      await result.current.flushBeforeNavigate()
    })

    expect(mutateAsync).toHaveBeenCalled()
    expect(persistDraftLocally).toHaveBeenCalled()
  })

  it('advances revisionRef on benign refetch without replacing the draft', async () => {
    mutateAsync.mockImplementation(async () => ({
      ...baseRecord,
      revision: 2,
      odometer: 88100,
    }))

    const { result, rerender } = renderHook(
      ({ record }) =>
        useCheckInDraftAutosave({
          orderId: 'order-1',
          record,
          readOnly: false,
        }),
      { initialProps: { record: baseRecord } },
    )

    await waitFor(() => {
      expect(result.current.draft?.odometer).toBe(88000)
    })

    act(() => {
      result.current.patchDraft({ odometer: 88100 })
    })

    await waitFor(() => {
      expect(result.current.saveStatus).toBe('saved')
    })

    mutateAsync.mockClear()

    rerender({
      record: { ...baseRecord, revision: 3, odometer: 88100 },
    })

    await waitFor(() => {
      expect(result.current.draft?.odometer).toBe(88100)
    })

    let flushedRevision: number | 'merged' | undefined = 0
    await act(async () => {
      flushedRevision = await result.current.flushBeforeNavigate()
    })
    expect(flushedRevision).toBe(3)
    expect(mutateAsync).not.toHaveBeenCalled()

    mutateAsync.mockClear()
    mutateAsync.mockResolvedValueOnce({
      ...baseRecord,
      revision: 4,
      odometer: 88100,
    })

    act(() => {
      result.current.patchDraft({ key_count: 1 })
    })

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalled()
    })

    expect(mutateAsync.mock.calls[0][0].body.expected_revision).toBe(3)
  })

  it('stores offline without a request and sends the latest draft once when the network is back', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    mutateAsync.mockReset()
    mutateAsync.mockResolvedValue({ ...baseRecord, revision: 2 })
    const persistDraftLocally = vi.fn(async () => {})

    const { result, rerender } = renderHook(
      ({ record }) =>
        useCheckInDraftAutosave({
          orderId: 'order-1',
          record,
          readOnly: false,
          persistDraftLocally,
        }),
      { initialProps: { record: baseRecord } },
    )
    await waitFor(() => {
      expect(result.current.draft?.odometer).toBe(88000)
    })

    act(() => {
      result.current.patchDraft({ odometer: 88100 })
    })
    let revision: number | 'merged' | undefined = 0
    await act(async () => {
      revision = await result.current.flushBeforeNavigate()
    })
    act(() => {
      result.current.patchDraft({ key_count: 2 })
    })
    await act(async () => {
      await result.current.flushBeforeNavigate()
    })

    expect(revision).toBeUndefined()
    expect(mutateAsync).not.toHaveBeenCalled()
    expect(persistDraftLocally).toHaveBeenLastCalledWith(
      expect.objectContaining({ key_count: 2 }),
      true,
      true,
      1,
      expect.objectContaining({ own: [] }),
    )

    // Someone else saved meanwhile: the send keeps the old base, so the server can refuse it.
    rerender({ record: { ...baseRecord, revision: 3 } })
    onLine.mockReturnValue(true)
    act(() => {
      window.dispatchEvent(new Event('online'))
    })

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledTimes(1)
    })
    expect(mutateAsync.mock.calls[0][0].body).toMatchObject({
      odometer: 88100,
      key_count: 2,
      expected_revision: 1,
    })
    onLine.mockRestore()
  })

  it('keeps a draft restored from the device unsent until the server has it', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    mutateAsync.mockReset()
    mutateAsync.mockResolvedValue({ ...baseRecord, revision: 2 })

    const { result } = renderHook(() =>
      useCheckInDraftAutosave({ orderId: 'order-1', record: baseRecord, readOnly: false }),
    )
    await waitFor(() => {
      expect(result.current.draft?.odometer).toBe(88000)
    })

    act(() => {
      result.current.restoreLocalDraft({ draft: { ...result.current.draft!, odometer: 88200 } }, 1)
    })
    let revision: number | 'merged' | undefined = 0
    await act(async () => {
      revision = await result.current.flushBeforeNavigate()
    })
    expect(revision).toBeUndefined()

    onLine.mockReturnValue(true)
    act(() => {
      window.dispatchEvent(new Event('online'))
    })

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledTimes(1)
    })
    expect(mutateAsync.mock.calls[0][0].body).toMatchObject({ odometer: 88200, expected_revision: 1 })
    onLine.mockRestore()
  })

  it('sends a photo link later when the save ran while the photo was still queued', async () => {
    mutateAsync.mockReset()
    mutateAsync.mockImplementation(async () => ({ ...baseRecord, revision: 2 }))
    const pendingMediaIds = vi.fn<() => Promise<string[]>>().mockResolvedValue([])
    const { result } = renderHook(() =>
      useCheckInDraftAutosave({
        orderId: 'order-1',
        record: baseRecord,
        readOnly: false,
        pendingMediaIds,
      }),
    )
    await waitFor(() => expect(result.current.draft).not.toBeNull())
    const marker = { id: 'm', zone_id: 'ROOF' as const, type: 'DENT' as const, note: '', media_ids: ['photo'] }

    pendingMediaIds.mockResolvedValueOnce(['photo'])
    act(() => result.current.patchDraft({ damage_markers: [marker] }))
    await act(async () => {
      await result.current.flushBeforeNavigate()
    })
    expect(mutateAsync.mock.lastCall?.[0].body.damage_markers[0].media_ids).toEqual([])

    await act(async () => {
      await result.current.flushBeforeNavigate()
    })
    expect(mutateAsync.mock.lastCall?.[0].body.damage_markers[0].media_ids).toEqual(['photo'])
  })
})

describe('useCheckInDraftAutosave: km corrected on the order (AUT-3909)', () => {
  const corrected = { ...baseRecord, revision: 3, odometer: 88500 }

  async function openDraft(onRevisionConflict = vi.fn(async () => corrected)) {
    mutateAsync.mockReset()
    mutateAsync.mockImplementation(async ({ body }) => ({ ...baseRecord, ...body, revision: body.expected_revision + 1 }))
    const hook = renderHook(
      ({ record }) =>
        useCheckInDraftAutosave({ orderId: 'order-1', record, readOnly: false, onRevisionConflict }),
      { initialProps: { record: baseRecord } },
    )
    await waitFor(() => expect(hook.result.current.draft?.odometer).toBe(88000))
    return { ...hook, onRevisionConflict }
  }

  const sentBodies = () => mutateAsync.mock.calls.map(([call]) => call.body)

  it('takes the corrected km into an untouched draft, so a later edit sends it', async () => {
    const { result, rerender, onRevisionConflict } = await openDraft()

    rerender({ record: corrected })
    await waitFor(() => expect(result.current.draft?.odometer).toBe(88500))
    act(() => result.current.patchDraft({ key_count: 2 }))
    await act(async () => {
      await result.current.flushBeforeNavigate()
    })

    expect(sentBodies().at(-1)).toMatchObject({ odometer: 88500, key_count: 2, expected_revision: 3 })
    expect(onRevisionConflict).not.toHaveBeenCalled()
  })

  it('saves an unsaved edit on top of the corrected km', async () => {
    const { result, rerender } = await openDraft()

    act(() => result.current.patchDraft({ key_count: 2 }))
    rerender({ record: corrected })

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    expect(sentBodies()).toEqual([expect.objectContaining({ odometer: 88500, key_count: 2, expected_revision: 3 })])
  })

  it('raises the conflict and keeps the old revision when the user changed the km too', async () => {
    const { result, rerender, onRevisionConflict } = await openDraft()

    act(() => result.current.patchDraft({ odometer: 88100 }))
    rerender({ record: corrected })

    await waitFor(() => expect(onRevisionConflict).toHaveBeenCalledTimes(1))
    expect(result.current.draft?.odometer).toBe(88100)
    let revision: number | 'merged' | undefined = 0
    await act(async () => {
      revision = await result.current.flushBeforeNavigate()
    })
    expect(sentBodies().every((body) => body.expected_revision === 1)).toBe(true)
    expect(revision).not.toBe(3)
  })

  it('does not take km of its own save without an answer for a correction', async () => {
    const { result, rerender, onRevisionConflict } = await openDraft()
    mutateAsync.mockRejectedValueOnce(new TypeError('Failed to fetch'))

    act(() => result.current.patchDraft({ odometer: 88200 }))
    await act(async () => {
      await result.current.flushBeforeNavigate()
    })
    // Typed on while the server already holds the lost save.
    act(() => result.current.patchDraft({ odometer: 88300 }))
    rerender({ record: { ...baseRecord, revision: 2, odometer: 88200 } })

    expect(onRevisionConflict).not.toHaveBeenCalled()
    expect(result.current.draft?.odometer).toBe(88300)
  })

  /** Types the km and starts the save without waiting for its answer. */
  async function typeKm(hook: Awaited<ReturnType<typeof openDraft>>, odometer: number) {
    act(() => hook.result.current.patchDraft({ odometer }))
    let flushed: Promise<unknown> = Promise.resolve()
    await act(async () => {
      flushed = hook.result.current.flushBeforeNavigate()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    return { flushed }
  }

  const sentKm = () => sentBodies().map((body) => body.odometer)

  it.each([
    ['two lost saves with different km', 88200, 88300],
    ['the km set back to the original after a lost save', 88200, 88000],
  ])('keeps the draft without a conflict: %s', async (_name, first, second) => {
    const hook = await openDraft()
    mutateAsync.mockRejectedValue(new TypeError('Failed to fetch'))

    await typeKm(hook, first)
    await typeKm(hook, second)
    expect(sentKm()).toEqual([first, second])
    // The server holds the first save; the record is refetched before the retry.
    hook.rerender({ record: { ...baseRecord, revision: 2, odometer: first } })

    expect(hook.onRevisionConflict).not.toHaveBeenCalled()
    expect(hook.result.current.draft?.odometer).toBe(second)
  })

  it('takes over a superseded save that succeeded and leaves the newer km unsaved on top', async () => {
    const hook = await openDraft()
    const answers: Array<() => void> = []
    mutateAsync.mockImplementation(
      ({ body }) =>
        new Promise((resolve) => {
          answers.push(() => resolve({ ...baseRecord, ...body, revision: body.expected_revision + 1 }))
        }),
    )

    const first = await typeKm(hook, 88200)
    const second = await typeKm(hook, 88300)
    await act(async () => {
      answers[0]()
      await first.flushed
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    // The first save's record arrives while the newer one is still running.
    hook.rerender({ record: { ...baseRecord, revision: 2, odometer: 88200 } })
    expect(hook.onRevisionConflict).not.toHaveBeenCalled()
    expect(hook.result.current.draft?.odometer).toBe(88300)

    await act(async () => {
      answers[1]()
      await second.flushed
    })
    expect(sentBodies().at(-1)).toMatchObject({ odometer: 88300, expected_revision: 2 })
  })
})

describe('useCheckInDraftAutosave: the revision belongs to the record the draft is based on', () => {
  const http = (status: number, code?: string) => Object.assign(new Error('refused'), { status, code })

  async function openDraft(photos: Pick<Parameters<typeof useCheckInDraftAutosave>[0], 'pendingMediaIds' | 'givenUpMediaIds'> = {}) {
    mutateAsync.mockReset()
    mutateAsync.mockImplementation(async ({ body }) => ({ ...baseRecord, ...body, revision: body.expected_revision + 1 }))
    vi.mocked(toast.error).mockClear()
    const onRevisionConflict = vi.fn(async () => null)
    const hook = renderHook(
      ({ record }) => useCheckInDraftAutosave({ orderId: 'order-1', record, readOnly: record.status === 'COMPLETED', onRevisionConflict, ...photos }),
      { initialProps: { record: baseRecord } },
    )
    await waitFor(() => expect(hook.result.current.draft?.odometer).toBe(88000))
    const flush = async () => {
      let revision: number | 'merged' | undefined
      await act(async () => {
        revision = await hook.result.current.flushBeforeNavigate()
      })
      return revision
    }
    return { ...hook, flush, onRevisionConflict }
  }
  const lastBody = () => mutateAsync.mock.lastCall?.[0].body

  it('keeps an unsolved conflict on its old revision when no newer record is known', async () => {
    const { result, flush } = await openDraft()
    mutateAsync.mockRejectedValue(http(409, 'CHECK_IN_CONFLICT'))
    act(() => result.current.patchDraft({ odometer: 88100 }))
    await flush()
    act(() => void result.current.settleWithoutServer())
    act(() => result.current.patchDraft({ key_count: 2 }))

    expect(await flush()).toBeUndefined()
    expect(lastBody()).toMatchObject({ odometer: 88100, key_count: 2, expected_revision: 1 })
  })

  it('does not let a late record replace what is typed after an unsolved conflict', async () => {
    const { result, flush, rerender } = await openDraft()
    mutateAsync.mockRejectedValue(http(409, 'CHECK_IN_CONFLICT'))
    act(() => result.current.patchDraft({ odometer: 88100 }))
    await flush()
    act(() => void result.current.settleWithoutServer())
    rerender({ record: { ...baseRecord, revision: 3, odometer: 89000 } })

    expect(result.current.draft?.odometer).toBe(88100)
  })

  it('drops what was typed while the server version was on its way after a conflict, instead of sending it', async () => {
    const { result, flush, rerender } = await openDraft()
    mutateAsync.mockRejectedValueOnce(http(409, 'CHECK_IN_CONFLICT'))
    act(() => result.current.patchDraft({ odometer: 88100 }))
    await flush()
    act(() => result.current.patchDraft({ key_count: 2 }))
    rerender({ record: { ...baseRecord, revision: 3, odometer: 89000 } })
    await act(() => new Promise((resolve) => setTimeout(resolve, 900)))

    expect(result.current.draft).toMatchObject({ odometer: 89000, key_count: 0 })
    expect(mutateAsync).toHaveBeenCalledTimes(1)
  })

  it('does not repeat a running save over values that were taken over meanwhile', async () => {
    const { result, rerender, onRevisionConflict } = await openDraft()
    const theirs = { ...baseRecord, revision: 2, items_left: 'Kindersitz' }
    let refuse = () => {}
    mutateAsync.mockImplementationOnce(() => new Promise((_, reject) => {
      refuse = () => reject(http(409, 'CHECK_IN_CONFLICT'))
    }))
    vi.mocked(fetchWorkshopCheckInRecord).mockResolvedValueOnce(theirs)
    act(() => result.current.patchDraft({ odometer: 88100 }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1))
    rerender({ record: theirs })
    await act(async () => refuse())
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(2))

    expect(mutateAsync.mock.calls[1][0].body).toMatchObject({ odometer: 88100, items_left: 'Kindersitz', expected_revision: 2 })
    expect(onRevisionConflict).not.toHaveBeenCalled()
  })

  it('stores nothing to send when a value is typed and put back before the autosave runs', async () => {
    const stored: Array<[string, boolean]> = []
    const persistDraftLocally = async (draft: { items_left: string }, dirty: boolean) => {
      stored.push([draft.items_left, dirty])
    }
    const { result } = renderHook(() =>
      useCheckInDraftAutosave({ orderId: 'order-1', record: baseRecord, readOnly: false, persistDraftLocally }),
    )
    await waitFor(() => expect(result.current.draft).not.toBeNull())
    act(() => result.current.patchDraft({ items_left: 'Koffer' }))
    act(() => result.current.patchDraft({ items_left: '' }))

    expect(stored).toEqual([['Koffer', true], ['', false]])
  })

  it('sends a value put back while the save of the other one is still running', async () => {
    const { result } = await openDraft()
    let answer = () => {}
    mutateAsync.mockImplementationOnce(({ body }) => new Promise((resolve) => {
      answer = () => resolve({ ...baseRecord, ...body, revision: 2 })
    }))
    act(() => result.current.patchDraft({ items_left: 'Koffer' }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1))
    act(() => result.current.patchDraft({ items_left: '' }))
    await act(() => new Promise((resolve) => setTimeout(resolve, 900)))
    await act(async () => answer())

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(2))
    expect(lastBody()).toMatchObject({ items_left: '', expected_revision: 2 })
  })

  it('gives no revision to complete with after a save that brought in a change the user has not seen', async () => {
    const { result, flush } = await openDraft()
    const theirs = { ...baseRecord, revision: 3, items_left: 'Kindersitz' }
    mutateAsync.mockRejectedValueOnce(http(409, 'CHECK_IN_CONFLICT'))
    vi.mocked(fetchWorkshopCheckInRecord).mockResolvedValueOnce(theirs)
    act(() => result.current.patchDraft({ odometer: 88100 }))

    expect(await flush()).toBe('merged')
    expect(result.current.draft).toMatchObject({ odometer: 88100, items_left: 'Kindersitz' })
    expect(await flush()).toBe(4)
  })

  it('says the same when a marker names a photo whose upload gave up', async () => {
    const { result, flush } = await openDraft({ pendingMediaIds: async () => ['lost'], givenUpMediaIds: () => ['lost'] })
    mutateAsync.mockRejectedValueOnce(http(409, 'CHECK_IN_CONFLICT'))
    vi.mocked(fetchWorkshopCheckInRecord).mockResolvedValueOnce({ ...baseRecord, revision: 3, items_left: 'Kindersitz' })
    const marker = { id: 'm', zone_id: 'ROOF' as const, type: 'DENT' as const, note: '', media_ids: ['lost'] }
    act(() => result.current.patchDraft({ damage_markers: [marker] }))

    expect(await flush()).toBe('merged')
    expect(lastBody()).toMatchObject({ items_left: 'Kindersitz', damage_markers: [{ ...marker, media_ids: [] }], expected_revision: 3 })
    // The link stays on the device for a retry and does not block completing.
    expect(result.current.draft?.damage_markers).toEqual([marker])
    expect(await flush()).toBe(4)
  })

  it('follows a revision that moves again between the reload and the second send', async () => {
    const { result, flush, onRevisionConflict } = await openDraft()
    for (const revision of [2, 3]) {
      mutateAsync.mockRejectedValueOnce(http(409, 'CHECK_IN_CONFLICT'))
      vi.mocked(fetchWorkshopCheckInRecord).mockResolvedValueOnce({ ...baseRecord, revision })
    }
    act(() => result.current.patchDraft({ odometer: 88100 }))

    expect(await flush()).toBe(4)
    expect(onRevisionConflict).not.toHaveBeenCalled()
  })

  it.each([
    ['is answered', [40, 60]],
    ['is overtaken', [60]],
    ['fails', [40]],
  ])('leaves no other value on the server when one is put back while its save waits in line and that save %s', async (outcome, expected) => {
    mutateAsync.mockReset()
    mutateAsync.mockImplementation(async ({ body }) => ({ ...baseRecord, ...body, revision: body.expected_revision + 1 }))
    const sendTurn = createCheckInSendTurn()
    const { result } = renderHook(() => useCheckInDraftAutosave({ orderId: 'order-1', record: baseRecord, readOnly: false, sendTurn }))
    await waitFor(() => expect(result.current.draft).not.toBeNull())
    // A photo upload is running.
    let uploaded = () => {}
    void sendTurn.run(() => new Promise<void>((resolve) => {
      uploaded = resolve
    }))
    act(() => result.current.patchDraft({ fuel_level: 40 }))
    await act(() => new Promise((resolve) => setTimeout(resolve, 900)))
    if (outcome === 'fails') mutateAsync.mockRejectedValueOnce(http(500))
    act(() => result.current.patchDraft({ fuel_level: 60 }))
    if (outcome === 'is overtaken') await act(() => new Promise((resolve) => setTimeout(resolve, 900)))
    await act(async () => uploaded())
    await act(() => new Promise((resolve) => setTimeout(resolve, 900)))

    const sent = mutateAsync.mock.calls.map(([call]) => call.body.fuel_level)
    expect(sent).toEqual(expected)
  })

  it('refuses a stored draft that is older than the record on the page', async () => {
    const { result, rerender } = await openDraft()
    rerender({ record: { ...baseRecord, revision: 2, items_left: 'Kindersitz' } })
    let restored = true
    act(() => {
      restored = result.current.restoreLocalDraft({ draft: { ...result.current.draft!, items_left: '' } }, 1)
    })

    expect(restored).toBe(false)
    expect(result.current.draft?.items_left).toBe('Kindersitz')
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('gives no revision to complete with while the server lacks the draft', async () => {
    const { result, flush } = await openDraft()
    mutateAsync.mockRejectedValue(http(500))
    act(() => result.current.patchDraft({ odometer: 88100 }))

    expect(await flush()).toBeUndefined()
  })

  /** The browser asks before the tab closes. */
  const warnsOnClose = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))

  it('keeps the warning before closing the tab for as long as the draft is refused', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const { result, flush } = await openDraft()
      mutateAsync.mockRejectedValue(http(400))
      act(() => result.current.patchDraft({ items_left: 'zu lang' }))
      await act(() => vi.advanceTimersByTimeAsync(1_000))
      expect(warnsOnClose()).toBe(true)

      await act(() => vi.advanceTimersByTimeAsync(25_000))
      expect(warnsOnClose()).toBe(true)
      // Changing the step flushes the draft.
      expect(await flush()).toBeUndefined()
      expect(warnsOnClose()).toBe(true)
      expect(mutateAsync).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('tries a refused draft again after each photo, but shows its error only once', async () => {
    const { result, flush } = await openDraft()
    mutateAsync.mockRejectedValue(http(400))
    act(() => result.current.patchDraft({ items_left: 'zu lang' }))
    await flush()
    for (let photo = 1; photo <= 4; photo += 1) {
      await act(async () => result.current.sendUnsent())
      await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1 + photo))
    }
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(warnsOnClose()).toBe(true)

    act(() => result.current.patchDraft({ items_left: 'auch zu lang' }))
    await flush()
    expect(toast.error).toHaveBeenCalledTimes(2)
  })

  it('sends a refused draft once and shows one error, until the user changes it', async () => {
    // Before the hook starts its retry timer.
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const { result } = await openDraft()
      mutateAsync.mockRejectedValue(http(400))
      await act(async () => void result.current.restoreLocalDraft({ draft: { ...result.current.draft!, items_left: 'zu lang' } }, 1))
      await act(() => vi.advanceTimersByTimeAsync(35_000))
      expect(mutateAsync).toHaveBeenCalledTimes(1)
      expect(toast.error).toHaveBeenCalledTimes(1)

      mutateAsync.mockImplementation(async ({ body }) => ({ ...baseRecord, ...body, revision: 2 }))
      act(() => result.current.patchDraft({ items_left: 'kurz' }))
      await act(() => vi.advanceTimersByTimeAsync(1_000))
      expect(lastBody()).toMatchObject({ items_left: 'kurz', expected_revision: 1 })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('useCheckInDraftAutosave: own photo delete (AUT-3908)', () => {
  const marker: CheckInDamageMarker = { id: 'marker-1', zone_id: 'ROOF', type: 'DENT', note: '', media_ids: ['photo-a'] }
  const added: CheckInDamageMarker = { id: 'marker-2', zone_id: 'ROOF', type: 'SCRATCH', note: '', media_ids: [] }

  it('keeps a damage added during the delete and raises no conflict', async () => {
    mutateAsync.mockReset().mockImplementation(() => new Promise(() => undefined))
    const record = { ...baseRecord, damage_markers_json: [marker] } as unknown as WorkshopCheckIn
    const onRevisionConflict = vi.fn(async () => record)
    const { result, rerender } = renderHook(
      (props) => useCheckInDraftAutosave({ orderId: 'order-1', record: props.record, readOnly: false, onRevisionConflict }),
      { initialProps: { record } },
    )
    await waitFor(() => expect(result.current.draft?.damage_markers).toHaveLength(1))

    const detached = { ...marker, media_ids: [] }
    act(() => result.current.forgetMedia('photo-a'))
    act(() => result.current.patchDraft({ damage_markers: [detached, added] }))
    rerender({ record: { ...record, revision: 2, damage_markers_json: [detached] } as unknown as WorkshopCheckIn })

    expect(onRevisionConflict).not.toHaveBeenCalled()
    expect(result.current.draft?.damage_markers).toEqual([detached, added])
  })

  async function openLinkedDraft() {
    const record = { ...baseRecord, damage_markers_json: [marker] } as unknown as WorkshopCheckIn
    const persist = vi.fn(async () => undefined)
    const synced = vi.fn(async () => undefined)
    const hook = renderHook(() =>
      useCheckInDraftAutosave({
        orderId: 'order-1',
        record,
        readOnly: false,
        persistDraftLocally: persist,
        onServerDraftSaved: synced,
      }),
    )
    await waitFor(() => expect(hook.result.current.draft?.damage_markers).toHaveLength(1))
    const lastWrite = () => persist.mock.lastCall as unknown as [{ damage_markers: CheckInDamageMarker[] }, boolean]
    return { ...hook, record, synced, lastWrite }
  }

  it('stores the cleaned draft as synchronised when the server already holds it', async () => {
    mutateAsync.mockReset()
    const { result, lastWrite } = await openLinkedDraft()

    act(() => result.current.forgetMedia('photo-a'))
    // The step drops the photo from the markers right after; nothing is left to change.
    act(() => result.current.patchDraft(() => null))

    expect(lastWrite()[0].damage_markers[0].media_ids).toEqual([])
    expect(lastWrite()[1]).toBe(false)
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('keeps the draft unsent until another edit is saved', async () => {
    const { result, record, synced, lastWrite } = await openLinkedDraft()
    mutateAsync.mockReset().mockResolvedValue({
      ...record,
      revision: 2,
      items_left: 'child seat',
      damage_markers_json: [{ ...marker, media_ids: [] }],
    })

    act(() => result.current.patchDraft({ items_left: 'child seat' }))
    act(() => result.current.forgetMedia('photo-a'))
    expect(lastWrite()[1]).toBe(true)
    expect(synced).not.toHaveBeenCalled()

    await act(async () => {
      await result.current.flushBeforeNavigate()
    })
    expect(synced).toHaveBeenCalledWith(expect.objectContaining({ items_left: 'child seat' }), 2)
  })
})
