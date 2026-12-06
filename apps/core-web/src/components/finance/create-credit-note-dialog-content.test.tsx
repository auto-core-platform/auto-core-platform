import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Invoice } from '@/api/types'
import { CreateCreditNoteDialog } from './create-credit-note-dialog-content'

const mutateAsync = vi.fn()
const creditContext = { remainingLines: [{ originalItemId: 'item-1', remainingQuantity: '2' }] }

vi.mock('@/api/useCreditNotes', () => ({
  useCreateCreditNote: () => ({ mutateAsync, isPending: false }),
  useInvoiceCreditContext: () => ({
    isLoading: false,
    data: creditContext,
  }),
}))
vi.mock('@/lib/i18n', () => ({ ensureNamespaceLoaded: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('@/components/ui/select', () => ({
  Select: ({ onValueChange }: { onValueChange: (v: string) => void }) => (
    <button type="button" onClick={() => onValueChange('PARTIAL')}>
      mode-partial
    </button>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: () => null,
  SelectItem: () => null,
}))
vi.mock('@/components/finance/create-credit-note-partial-lines-table', () => ({
  CreateCreditNotePartialLinesTable: (props: {
    partialLines: Array<{ originalItemId: string; quantity: string }>
    onPartialLinesChange: (lines: unknown[]) => void
  }) => (
    <input
      aria-label="qty"
      value={props.partialLines[0]?.quantity ?? ''}
      onChange={(e) =>
        props.onPartialLinesChange(
          props.partialLines.map((l) => ({ ...l, quantity: e.target.value })),
        )
      }
    />
  ),
}))

const invoice = {
  id: 'inv-1',
  date: '2026-12-06T00:00:00Z',
  tax_mode: 'STANDARD',
  items: [{ id: 'item-1', description: 'Montage' }],
} as unknown as Invoice

describe('CreateCreditNoteDialog partial quantity payload', () => {
  beforeEach(() => {
    mutateAsync.mockReset()
    mutateAsync.mockResolvedValue({ id: 'cn-1' })
  })
  afterEach(cleanup)

  it.each([
    ['0,5', '0.5'],
    ['0.5', '0.5'],
  ])('WHEN quantity %j is typed THEN the API receives %j', async (typed, expected) => {
    render(
      <CreateCreditNoteDialog invoice={invoice} open onOpenChange={vi.fn()} onCreated={vi.fn()} />,
    )
    fireEvent.change(screen.getByLabelText('Grund'), { target: { value: 'Kulanz' } })
    fireEvent.click(screen.getByText('mode-partial'))
    fireEvent.change(await screen.findByLabelText('qty'), { target: { value: typed } })
    fireEvent.click(screen.getByRole('button', { name: /Entwurf/ }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1))
    expect(mutateAsync.mock.calls[0][0].payload.lines).toEqual([
      { originalItemId: 'item-1', quantity: expected },
    ])
  })
})
