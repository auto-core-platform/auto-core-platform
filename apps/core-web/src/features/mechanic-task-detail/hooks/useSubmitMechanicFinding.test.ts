import { renderHook, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { toast } from 'sonner'
import * as mechanicApi from '@/api/mechanic'
import { useSubmitMechanicFinding } from './useSubmitMechanicFinding'

vi.mock('@/api/mechanic')
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as ReturnType<typeof vi.fn>

describe('useSubmitMechanicFinding', () => {
  const flushAndSaveNotes = vi.fn().mockResolvedValue(undefined)
  const mutateAsync = vi.fn().mockResolvedValue({
    proposalId: 'p1',
    traceId: 't1',
    actionType: 'workshop_order.mechanic_finding',
    status: 'PENDING',
    createdAt: '2026-12-08T08:41:00.000Z',
  })

  beforeEach(() => {
    vi.clearAllMocks()
    asMock(mechanicApi.useSubmitMechanicFinding).mockReturnValue({
      mutateAsync,
      isPending: false,
      error: null,
    })
  })

  it('reportText saves the given text into the notes and reports it as sent (AUT-3190)', async () => {
    const { result } = renderHook(() =>
      useSubmitMechanicFinding({ taskId: 'task-1', disabled: false, hasNotes: false, flushAndSaveNotes }),
    )

    await act(async () => {
      await result.current.reportText('Mangel: Bremsen – rissig')
    })

    expect(flushAndSaveNotes).toHaveBeenCalledWith('Mangel: Bremsen – rissig')
    expect(mutateAsync).toHaveBeenCalledTimes(1)
    expect(result.current.sentText).toBe('Mangel: Bremsen – rissig')
  })

  it.each([
    ['the task is done', { disabled: true, uploading: false }],
    ['a photo is uploading', { disabled: false, uploading: true }],
  ])('reportText sends nothing while %s (AUT-3190)', async (_state, state) => {
    const { result } = renderHook(() =>
      useSubmitMechanicFinding({ taskId: 'task-1', hasNotes: true, flushAndSaveNotes, ...state }),
    )

    await act(async () => {
      await result.current.reportText('Mangel')
    })

    expect(flushAndSaveNotes).not.toHaveBeenCalled()
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('sends the attached photos as media_ids', async () => {
    const { result } = renderHook(() =>
      useSubmitMechanicFinding({
        taskId: 'task-1',
        disabled: false,
        hasNotes: true,
        mediaIds: ['m1', 'm2'],
        flushAndSaveNotes,
      }),
    )

    await act(async () => {
      await result.current.submitFinding()
    })

    expect(mutateAsync).toHaveBeenCalledWith({
      taskId: 'task-1',
      payload: { command_id: expect.any(String), media_ids: ['m1', 'm2'] },
    })
  })

  it('calls onSent after a successful send only', async () => {
    const onSent = vi.fn()
    mutateAsync.mockRejectedValueOnce(new Error('post failed'))
    const { result } = renderHook(() =>
      useSubmitMechanicFinding({ taskId: 'task-1', disabled: false, hasNotes: true, onSent, flushAndSaveNotes }),
    )

    await act(async () => {
      await result.current.submitFinding()
    })
    expect(onSent).not.toHaveBeenCalled()

    await act(async () => {
      await result.current.submitFinding()
    })
    expect(onSent).toHaveBeenCalledTimes(1)
  })

  it('cannot submit while a photo is uploading and reports the sent ids', async () => {
    const onSent = vi.fn()
    const { result, rerender } = renderHook(
      ({ uploading }) =>
        useSubmitMechanicFinding({ taskId: 'task-1', disabled: false, hasNotes: true, uploading, attachedIds: ['m1'], onSent, flushAndSaveNotes }),
      { initialProps: { uploading: true } },
    )
    expect(result.current.canSubmitFinding).toBe(false)
    await act(async () => {
      await result.current.submitFinding()
    })
    expect(onSent).not.toHaveBeenCalled()

    rerender({ uploading: false })
    expect(result.current.canSubmitFinding).toBe(true)
    await act(async () => {
      await result.current.submitFinding()
    })
    expect(onSent).toHaveBeenCalledWith(['m1'])
  })

  it('omits media_ids so the server attaches all authorized task media', async () => {
    const { result } = renderHook(() =>
      useSubmitMechanicFinding({
        taskId: 'task-1',
        disabled: false,
        hasNotes: true,
        flushAndSaveNotes,
      }),
    )

    await act(async () => {
      await result.current.submitFinding()
    })

    expect(mutateAsync).toHaveBeenCalledWith({
      taskId: 'task-1',
      payload: { command_id: expect.any(String) },
    })
    expect(mutateAsync.mock.calls[0]?.[0].payload).not.toHaveProperty('media_ids')
  })

  it('sends an empty media_ids list when nothing new is attached after a send', async () => {
    const { result } = renderHook(() =>
      useSubmitMechanicFinding({ taskId: 'task-1', disabled: false, hasNotes: true, mediaIds: [], flushAndSaveNotes }),
    )

    await act(async () => {
      await result.current.submitFinding()
    })

    expect(mutateAsync.mock.calls[0]?.[0].payload.media_ids).toEqual([])
  })

  it('toasts when note flush fails and does not post', async () => {
    flushAndSaveNotes.mockRejectedValueOnce(new Error('save failed'))
    const { result } = renderHook(() =>
      useSubmitMechanicFinding({
        taskId: 'task-1',
        disabled: false,
        hasNotes: true,
        flushAndSaveNotes,
      }),
    )

    await act(async () => {
      await result.current.submitFinding()
    })

    expect(toast.error).toHaveBeenCalledWith('Diagnose-Notizen konnten nicht gespeichert werden')
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('toasts when submit fails and reuses command_id on retry', async () => {
    mutateAsync.mockRejectedValueOnce(new Error('post failed'))
    const { result } = renderHook(() =>
      useSubmitMechanicFinding({
        taskId: 'task-1',
        disabled: false,
        hasNotes: true,
        flushAndSaveNotes,
      }),
    )

    await act(async () => {
      await result.current.submitFinding()
    })
    expect(toast.error).toHaveBeenCalledWith('Befund konnte nicht gesendet werden')

    mutateAsync.mockResolvedValueOnce({
      proposalId: 'p1',
      traceId: 't1',
      actionType: 'workshop_order.mechanic_finding',
    })
    await act(async () => {
      await result.current.submitFinding()
    })

    const firstId = mutateAsync.mock.calls[0]?.[0].payload.command_id
    const secondId = mutateAsync.mock.calls[1]?.[0].payload.command_id
    expect(firstId).toBe(secondId)
    expect(toast.success).toHaveBeenCalled()
  })

  it('blocks resending unchanged text and re-enables after an edit', async () => {
    const { result, rerender } = renderHook(
      ({ notes }) =>
        useSubmitMechanicFinding({
          taskId: 'task-1',
          disabled: false,
          hasNotes: true,
          notesValue: notes,
          flushAndSaveNotes,
        }),
      { initialProps: { notes: 'Brake discs worn' } },
    )
    expect(result.current.canSubmitFinding).toBe(true)

    await act(async () => {
      await result.current.submitFinding()
    })
    expect(result.current.sentFinding).toMatchObject({ status: 'PENDING' })
    expect(result.current.canSubmitFinding).toBe(false)

    await act(async () => {
      await result.current.submitFinding()
    })
    expect(mutateAsync).toHaveBeenCalledTimes(1)

    rerender({ notes: 'Brake discs worn, pads too' })
    expect(result.current.canSubmitFinding).toBe(true)
  })

  it('seeds the sent state from the server finding and refetches after a send', async () => {
    const refetchTask = vi.fn().mockResolvedValue(undefined)
    const { result, rerender } = renderHook(
      ({ notes }) =>
        useSubmitMechanicFinding({
          taskId: 'task-1',
          disabled: false,
          hasNotes: true,
          notesValue: notes,
          serverFinding: {
            text: 'Brake discs worn',
            sentAt: '2026-12-08T07:00:00.000Z',
            status: 'APPROVED',
          },
          refetchTask,
          flushAndSaveNotes,
        }),
      { initialProps: { notes: 'Brake discs worn' } },
    )
    expect(result.current.sentFinding).toEqual({
      sentAt: '2026-12-08T07:00:00.000Z',
      status: 'APPROVED',
    })
    expect(result.current.canSubmitFinding).toBe(false)

    rerender({ notes: 'Brake discs worn, pads too' })
    expect(result.current.canSubmitFinding).toBe(true)

    await act(async () => {
      await result.current.submitFinding()
    })
    expect(refetchTask).toHaveBeenCalledTimes(1)
    expect(result.current.sentFinding?.status).toBe('PENDING')
  })

  it.each([
    ['done', { disabled: true, hasNotes: true }],
    ['uploading', { hasNotes: true, uploading: true }],
    ['noText', { hasNotes: false }],
    ['textForPhotos', { hasNotes: false, attachedIds: ['m1'] }],
    ['unchanged', { hasNotes: true, notesValue: 'Alt', serverFinding: { text: 'Alt', sentAt: '2026-08-27T10:00:00Z', status: 'PENDING' } }],
    ['additionForPhotos', { hasNotes: true, notesValue: 'Alt', attachedIds: ['m1'], serverFinding: { text: 'Alt', sentAt: '2026-08-27T10:00:00Z', status: 'PENDING' } }],
    [null, { hasNotes: true, notesValue: 'Neu', attachedIds: ['m1'] }],
  ] as const)('names why sending is blocked: %s (AUT-3208)', (reason, state) => {
    const { result } = renderHook(() =>
      useSubmitMechanicFinding({ taskId: 'task-1', disabled: false, flushAndSaveNotes, ...state, attachedIds: 'attachedIds' in state ? [...state.attachedIds] : [] }),
    )

    expect(result.current.blockedReason).toBe(reason)
    expect(result.current.canSubmitFinding).toBe(reason === null)
  })
})
