import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CancelWorkshopOrderPreviewIssuedItem } from '@/api/workshop'
import { changeUiLanguage } from '@/lib/i18n'
import { deWorkshop } from '@/test/de-workshop'
import { IssuedQuantityReduceDialog } from './IssuedQuantityReduceDialog'
import type { IssuedQuantityQuestion } from './useIssuedQuantityReduce'

const mocks = vi.hoisted(() => ({ preview: {} as Record<string, unknown>, enabled: vi.fn() }))
vi.mock('@/api/workshop', () => ({
  useWorkshopOrderCancelPreview: (_orderId: string, enabled: boolean) => {
    mocks.enabled(enabled)
    return mocks.preview
  },
}))
vi.mock('@/api/locations', () => ({
  useLocations: () => ({
    data: ['1', '2'].map((n) => ({ id: `bin-${n}`, code: `A-0${n}`, name: `Fach ${n}`, type: 'bin', parent_id: null })),
  }),
}))

const texts = deWorkshop.partBlockers.returnDialog
const statusTexts = deWorkshop.statusMenu.dialog
const question: IssuedQuantityQuestion = {
  line: { id: 'p-1', type: 'PART', itemNo: 'ZK-1', description: 'Zündkerze', qty: 6, unitPrice: 12, unit: 'pcs' },
  issued: 6,
  quantity: 4,
  returned: 2,
}

function issue(over: Partial<CancelWorkshopOrderPreviewIssuedItem>) {
  return {
    reservationId: 'res-1',
    lineItemId: 'p-1',
    quantity: 6,
    resolvedLocation: { id: 'bin-1', code: 'A-01', name: 'Fach 1' },
    issueSource: 'LEDGER',
    ...over,
  }
}

const answer = (...issuedParts: ReturnType<typeof issue>[]) => ({
  data: { stagedParts: [], issuedParts },
  isError: false,
  isFetchedAfterMount: true,
})

function renderDialog(over: Partial<IssuedQuantityQuestion> = {}, isPending = false) {
  const onConfirm = vi.fn(async () => {})
  const ui = (pending: boolean) => (
    <IssuedQuantityReduceDialog
      orderId='wo-1'
      question={{ ...question, ...over }}
      isPending={pending}
      onClose={vi.fn()}
      onConfirm={onConfirm}
    />
  )
  const { rerender } = render(ui(isPending))
  return { onConfirm, show: (pending: boolean) => rerender(ui(pending)) }
}

const confirmButton = () => screen.getByRole('button', { name: texts.confirmReturn })
const binPicker = () => screen.queryByRole('combobox', { name: texts.locationLabel })

describe('IssuedQuantityReduceDialog (AUT-4827)', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    await changeUiLanguage('de')
  })
  afterEach(cleanup)

  it('proposes the bin of the newest issue of this line and returns there', () => {
    mocks.preview = answer(
      issue({ quantity: 3 }),
      issue({ reservationId: 'res-2', quantity: 3, resolvedLocation: { id: 'bin-2', code: 'A-02', name: 'Fach 2' } }),
      issue({ reservationId: 'res-3', lineItemId: 'other' }),
    )
    const { onConfirm } = renderDialog()

    expect(binPicker()).toHaveTextContent('A-02')
    fireEvent.click(confirmButton())
    expect(onConfirm).toHaveBeenCalledWith({ returnLocationId: 'bin-2' })
  })

  it('says that a bin is missing when none is proposed', () => {
    mocks.preview = answer(issue({ resolvedLocation: null }))
    renderDialog()

    expect(confirmButton()).toBeDisabled()
    expect(confirmButton()).toHaveAccessibleDescription(texts.locationRequired)
  })

  it('shows litres with their unit', () => {
    mocks.preview = answer(issue({ quantity: 1.5 }))
    renderDialog({ line: { ...question.line, unit: 'l' }, issued: 1.5, quantity: 1.2, returned: 0.3 })

    expect(screen.getByRole('dialog', { name: '0,3 l zurück ins Lager?' })).toHaveTextContent('Menge 1,5 l → 1,2 l')
  })

  it('cannot return more than the bookings cover', () => {
    mocks.preview = answer(issue({ quantity: 1 }), issue({ reservationId: 'res-2', quantity: 5, issueSource: 'MISSING' }))
    renderDialog()

    expect(confirmButton()).toBeDisabled()
    expect(confirmButton()).toHaveAccessibleDescription(statusTexts.issuedMissingBooking)
    expect(binPicker()).toBeNull()
  })

  it('waits for a fresh proposal with the focus on the question', async () => {
    mocks.preview = { ...answer(issue({})), isFetchedAfterMount: false }
    renderDialog()

    expect(confirmButton()).toHaveAccessibleDescription(statusTexts.loadingParts)
    expect(binPicker()).toBeNull()
    await waitFor(() => expect(document.getElementById('return-staged-part-summary')).toHaveFocus())
  })

  it('lets the user choose the bin when the proposal cannot be loaded', () => {
    mocks.preview = { data: undefined, isError: true, isFetchedAfterMount: true }
    renderDialog()

    expect(binPicker()).toBeInTheDocument()
    expect(confirmButton()).toHaveAccessibleDescription(texts.locationRequired)
  })

  it('does not reload the proposal while booking', () => {
    mocks.preview = answer(issue({}))
    const { show } = renderDialog()
    expect(mocks.enabled).toHaveBeenLastCalledWith(true)
    show(true)

    expect(mocks.enabled).toHaveBeenLastCalledWith(false)
    expect(screen.getByRole('button', { name: texts.returning })).toBeDisabled()
  })

  it('asks the same in English', async () => {
    await changeUiLanguage('en')
    mocks.preview = answer(issue({}))
    renderDialog()

    expect(screen.getByRole('dialog', { name: 'Return 2 pcs to stock?' })).toHaveTextContent('quantity 6 pcs → 4 pcs')
  })
})
