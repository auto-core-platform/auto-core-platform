import { act, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CreditNoteResponseDto } from '@/api/useCreditNotes'
import { DocumentSaveIndicator } from '@/components/document-save/DocumentSaveIndicator'
import { DOCUMENT_AUTOSAVE_DEBOUNCE_MS } from '@/hooks/useDebouncedAutoSave'
import { i18n } from '@/lib/i18n'
import { useCreditNoteDraft, type CreditNoteDraft } from './useCreditNoteDraft'

const mutateAsync = vi.fn()

vi.mock('@/api/usePostingLock', () => ({ useBookingLock: () => undefined }))
vi.mock('@/api/useCreditNotes', () => ({
  useUpdateCreditNoteDraft: () => ({ mutateAsync }),
}))

const creditNote = {
  id: 'cn-1',
  status: 'DRAFT',
  date: '2026-12-06',
  reason: 'Kulanz',
  version: 1,
  items: [{ originalInvoiceItemId: 'a', quantity: '0', snapshot: { credit_amount_net: '48.00' } }],
  remainingLines: [
    { originalItemId: 'a', remainingQuantity: '1', remainingNet: '480.00' },
    { originalItemId: 'b', remainingQuantity: '1', remainingNet: '120.00' },
  ],
} as unknown as CreditNoteResponseDto

let draft: CreditNoteDraft

function Harness() {
  const current = useCreditNoteDraft({ id: 'cn-1', creditNote, canEditDraft: true })
  useEffect(() => {
    draft = current
  })
  return <DocumentSaveIndicator status={current.saveStatus} />
}

const amount = (originalItemId: string, netAmount: string) => ({ originalItemId, quantity: '0', netAmount })

async function edit(lines: ReturnType<typeof amount>[]) {
  act(() => {
    draft.setLines(lines)
    draft.queueAutoSave({ lines })
  })
  await act(() => vi.advanceTimersByTimeAsync(DOCUMENT_AUTOSAVE_DEBOUNCE_MS))
}

const tabCloseIsHeld = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))

describe('useCreditNoteDraft save status with an invalid line', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mutateAsync.mockReset()
    mutateAsync.mockResolvedValue({ version: 2 })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('WHEN a line is left empty after a save THEN later changes read as not saved and leaving warns', async () => {
    render(<Harness />)
    const saved = i18n.t('common:documentSave.saved')
    const notSaved = i18n.t('common:documentSave.invalid')

    await edit([amount('a', '50,00')])
    expect(screen.getByText(saved)).toBeInTheDocument()

    await edit([amount('a', '50,00'), amount('b', '')])
    await edit([amount('a', '55,00'), amount('b', '')])

    expect(screen.getByText(notSaved)).toBeInTheDocument()
    expect(screen.queryByText(saved)).not.toBeInTheDocument()
    expect(mutateAsync).toHaveBeenCalledTimes(1)
    expect(tabCloseIsHeld()).toBe(true)

    await edit([amount('a', '55,00'), amount('b', '10')])

    expect(screen.getByText(saved)).toBeInTheDocument()
    expect(mutateAsync.mock.calls[1][0].payload.lines).toEqual([
      { originalItemId: 'a', netAmount: '55.00' },
      { originalItemId: 'b', netAmount: '10.00' },
    ])
    expect(tabCloseIsHeld()).toBe(false)
  })
})
