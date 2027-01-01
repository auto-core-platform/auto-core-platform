import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CreditNoteResponseDto } from '@/api/useCreditNotes'
import { useCreditNoteDraft } from './useCreditNoteDraft'

const mutateAsync = vi.hoisted(() => vi.fn())
const mutation = vi.hoisted(() => ({ mutateAsync }))

vi.mock('@/api/usePostingLock', () => ({ useBookingLock: () => undefined }))
vi.mock('@/api/useCreditNotes', () => ({
  useUpdateCreditNoteDraft: () => mutation,
}))

const creditNote = {
  id: 'cn-1',
  status: 'DRAFT',
  date: '2026-03-01',
  reason: 'Kulanz',
  version: 3,
  items: [{ originalInvoiceItemId: 'item-1', quantity: '1' }],
  remainingLines: [{ originalItemId: 'item-1', remainingQuantity: '2' }],
} as unknown as CreditNoteResponseDto

describe('useCreditNoteDraft while the date text is no date (AUT-3256)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mutateAsync.mockReset().mockResolvedValue({ version: 4 })
  })
  afterEach(() => vi.useRealTimers())

  it('drops a waiting save, reports "not saved" and sends it once the date is valid', async () => {
    const { result } = renderHook(() => useCreditNoteDraft({ id: 'cn-1', creditNote, canEditDraft: true }))
    act(() => result.current.queueAutoSave({ reason: 'Nachlass' }))

    act(() => result.current.invalidDates.report.date(true))
    await act(() => vi.advanceTimersByTimeAsync(2000))

    expect(mutateAsync).not.toHaveBeenCalled()
    expect(result.current.saveStatus).toBe('invalid')

    act(() => result.current.invalidDates.report.date(false))
    await act(() => vi.advanceTimersByTimeAsync(2000))

    expect(mutateAsync).toHaveBeenCalledTimes(1)
    expect(mutateAsync.mock.calls[0][0].payload.reason).toBe('Nachlass')
    expect(result.current.saveStatus).toBe('saved')
  })
})
