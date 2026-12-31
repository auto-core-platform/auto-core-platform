import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CreditNoteResponseDto } from '@/api/useCreditNotes'
import { accessForRole } from '@/access/test-access'
import deErrors from '../../../../../locales/de/errors.json'
import type { CreditNoteDraft } from './useCreditNoteDraft'
import { useCreditNoteActions } from './useCreditNoteActions'

const finalize = vi.hoisted(() => vi.fn())
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/useCreditNotes', () => ({
  useFinalizeCreditNote: () => ({ mutateAsync: finalize }),
  useVoidCreditNote: () => ({ mutateAsync: vi.fn().mockResolvedValue(undefined) }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>

describe('useCreditNoteActions void', () => {
  it('drops an unsaved draft change, so leaving neither sends nor reports it (AUT-3322)', async () => {
    const clearPendingSave = vi.fn()
    const creditNote = { id: 'cn-1', originalInvoiceId: 'inv-1' } as CreditNoteResponseDto
    const { result } = renderHook(
      () => useCreditNoteActions(creditNote, { version: 1, reason: '', clearPendingSave } as unknown as CreditNoteDraft),
      { wrapper },
    )

    await act(() => result.current.handleVoid())

    expect(clearPendingSave).toHaveBeenCalledOnce()
  })
})

describe('useCreditNoteActions finalize without a clear answer (AUT-4541)', () => {
  const saveDraft = vi.fn()
  const flush = vi.fn()
  const draftWith = (reason: string, version = 2) =>
    ({ date: '2026-03-01', reason, lines: [], version, saveDraft, flush, hasInvalidLines: false, dateBeforeInvoice: false }) as unknown as CreditNoteDraft
  const creditNote = { id: 'cn-1', originalInvoiceId: 'inv-1' } as CreditNoteResponseDto
  const refused = (status: number, code: string) => Object.assign(new Error(code), { status, data: { statusCode: status, code } })
  const sent = () => finalize.mock.calls.map(([input]) => input.payload)

  function setup() {
    return renderHook(({ draft }) => useCreditNoteActions(creditNote, draft), { wrapper, initialProps: { draft: draftWith('Falscher Empfänger') } })
  }

  beforeEach(() => {
    vi.clearAllMocks()
    finalize.mockReset()
    saveDraft.mockResolvedValue(2)
    flush.mockResolvedValue(true)
  })

  it.each([
    ['is lost', () => new TypeError('Failed to fetch')],
    ['is a 502', () => refused(502, 'HTTP_502')],
    ['is a 409 that can hide a commit', () => refused(409, 'CREDIT_NOTE_CONCURRENT')],
  ])('WHEN the answer %s THEN the next confirm sends the same request without a save', async (_name, error) => {
    finalize.mockRejectedValueOnce(error()).mockResolvedValueOnce({})
    const { result } = setup()
    await act(() => result.current.handleFinalize())
    await act(() => result.current.handleFinalize())

    expect(sent()).toHaveLength(2)
    expect(sent()[0]).toEqual({ expectedVersion: 2, idempotencyKey: expect.any(String) })
    expect(sent()[1]).toEqual(sent()[0])
    expect(saveDraft).toHaveBeenCalledOnce()
    expect(flush).toHaveBeenCalledOnce()
  })

  it('WHEN the draft was changed in between THEN it is saved and sent with a new key', async () => {
    finalize.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce({})
    const { result, rerender } = setup()
    await act(() => result.current.handleFinalize())
    saveDraft.mockResolvedValue(3)
    rerender({ draft: draftWith('Falscher Monat') })
    await act(() => result.current.handleFinalize())

    expect(saveDraft).toHaveBeenCalledTimes(2)
    expect(sent()[1].expectedVersion).toBe(3)
    expect(sent()[1].idempotencyKey).not.toBe(sent()[0].idempotencyKey)
  })

  it('WHEN the server clearly refuses THEN the next confirm is a new request', async () => {
    finalize.mockRejectedValueOnce(refused(422, 'FISCAL_PERIOD_LOCKED')).mockResolvedValueOnce({})
    const { result } = setup()
    await act(() => result.current.handleFinalize())
    await act(() => result.current.handleFinalize())

    expect(saveDraft).toHaveBeenCalledTimes(2)
    expect(sent()[1].idempotencyKey).not.toBe(sent()[0].idempotencyKey)
  })

  it('WHEN the rest of the invoice changed under a billing error THEN the reason says to make the draft again', () => {
    const { result } = renderHook(
      () => useCreditNoteActions({ ...creditNote, billingError: true }, { ...draftWith('Falscher Empfänger'), hasInvalidLines: true }),
      { wrapper },
    )
    expect(result.current.finalizeBlocker).toBe(deErrors.codes.CREDIT_NOTE_BILLING_ERROR_NOT_FULL)
  })
})
