import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CreditNoteResponseDto } from '@/api/useCreditNotes'
import { useCreditNoteDraft } from './useCreditNoteDraft'

const mutateAsync = vi.fn()

vi.mock('@/api/usePostingLock', () => ({ useBookingLock: () => undefined }))
vi.mock('@/api/useCreditNotes', () => ({
  useUpdateCreditNoteDraft: () => ({ mutateAsync }),
}))
vi.mock('@/hooks/useDebouncedAutoSave', () => ({
  useDebouncedAutoSave: () => ({
    saveStatus: 'idle',
    triggerAutoSave: vi.fn(),
    clearPendingSave: vi.fn(),
    abortInFlightSave: vi.fn(),
    markInvalid: vi.fn(),
  }),
}))

const creditNote = {
  id: 'cn-1',
  status: 'DRAFT',
  date: '2026-12-06',
  reason: 'Kulanz',
  version: 3,
  items: [{ originalInvoiceItemId: 'item-1', quantity: '1' }],
  remainingLines: [{ originalItemId: 'item-1', remainingQuantity: '2' }],
} as unknown as CreditNoteResponseDto

describe('useCreditNoteDraft autosave payload', () => {
  beforeEach(() => {
    mutateAsync.mockReset()
    mutateAsync.mockResolvedValue({ version: 4 })
  })

  it.each([
    ['0,25', '0.25'],
    ['0.25', '0.25'],
  ])('WHEN quantity %j is saved THEN the API receives %j', async (typed, expected) => {
    const { result } = renderHook(() => useCreditNoteDraft({ id: 'cn-1', creditNote, canEditDraft: true }))
    act(() => result.current.setLines([{ originalItemId: 'item-1', quantity: typed }]))

    await act(async () => {
      await result.current.saveDraft(
        {
          date: '2026-12-06',
          reason: 'Kulanz',
          lines: [{ originalItemId: 'item-1', quantity: typed }],
          version: 3,
        },
        new AbortController().signal,
      )
    })

    expect(mutateAsync).toHaveBeenCalledTimes(1)
    expect(mutateAsync.mock.calls[0][0].payload.lines).toEqual([
      { originalItemId: 'item-1', quantity: expected },
    ])
  })
})
