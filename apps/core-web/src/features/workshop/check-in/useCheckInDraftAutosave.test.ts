// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useCheckInDraftAutosave } from './useCheckInDraftAutosave'
import type { WorkshopCheckIn } from '@/api/workshop-check-in'

const mutateAsync = vi.fn()

vi.mock('@/api/workshop-check-in', () => ({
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

    let flushedRevision = 0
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
    let revision = 0
    await act(async () => {
      revision = await result.current.flushBeforeNavigate()
    })
    expect(sentBodies().every((body) => body.expected_revision === 1)).toBe(true)
    expect(revision).not.toBe(3)
  })
})
