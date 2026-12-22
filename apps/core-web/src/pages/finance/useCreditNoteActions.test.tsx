import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { CreditNoteResponseDto } from '@/api/useCreditNotes'
import { accessForRole } from '@/access/test-access'
import type { CreditNoteDraft } from './useCreditNoteDraft'
import { useCreditNoteActions } from './useCreditNoteActions'

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/useCreditNotes', () => ({
  useFinalizeCreditNote: () => ({ mutateAsync: vi.fn() }),
  useVoidCreditNote: () => ({ mutateAsync: vi.fn().mockResolvedValue(undefined) }),
}))

describe('useCreditNoteActions void', () => {
  it('drops an unsaved draft change, so leaving neither sends nor reports it (AUT-3322)', async () => {
    const clearPendingSave = vi.fn()
    const creditNote = { id: 'cn-1', originalInvoiceId: 'inv-1' } as CreditNoteResponseDto
    const { result } = renderHook(
      () => useCreditNoteActions(creditNote, { version: 1, reason: '', clearPendingSave } as unknown as CreditNoteDraft),
      { wrapper: ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter> },
    )

    await act(() => result.current.handleVoid())

    expect(clearPendingSave).toHaveBeenCalledOnce()
  })
})
