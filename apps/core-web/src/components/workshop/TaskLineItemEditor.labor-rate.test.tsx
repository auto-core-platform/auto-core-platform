import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as workshopApi from '@/api/workshop'
import * as laborApi from '@/api/labor'
import * as standardFeesApi from '@/api/standard-fees'
import { initI18n } from '@/lib/i18n'
import { deWorkshop } from '@/test/de-workshop'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import { TaskLineItemEditorOnPage as TaskLineItemEditor } from '@/test/task-line-editor-on-page'

const tle = deWorkshop.taskLineEditor

vi.mock('@/api/workshop')
vi.mock('@/api/labor')
vi.mock('@/api/standard-fees')
// Removing a part that is on order has its own tests (features/part-cancellations).
vi.mock('./useOnOrderPartLineRemoval', () => ({
  useOnOrderPartLineRemoval: () => ({
    remove: (_lineId: string, proceed: () => void) => proceed(),
    dialog: { parts: [], wish: 'CANCEL', onWishChange: () => {}, onClose: () => {}, onConfirm: () => {} },
  }),
}))

const unrelated = {
  id: 'op-1', code: 'AW-9', description: 'Klimaservice', hourlyRate: 142, standardHours: 1, timeSource: 'OPERATION',
}

function mockSuggestions(labor: unknown[]) {
  vi.mocked(workshopApi.useCatalogSearch).mockReturnValue({ data: { labor, parts: [] }, isFetching: false } as never)
}

function mockGroupRate(rate: number | null) {
  // Absent on the base branch, where the regression test must still reach its rate assertion.
  vi.mocked(laborApi.useCustomerLaborRate)?.mockReturnValue({ data: rate } as never)
}

function chooseFreeTextLabor(text = 'Scheibe kleben') {
  const onChange = vi.fn()
  renderWithQueryClient(
    <TaskLineItemEditor workshopOrderId='wo-1' laborContext={{ customerId: 'cus-1' }} taskId='task-1' lineItems={[]} readOnly={false} onLineItemsChange={onChange} />,
  )
  fireEvent.change(screen.getByLabelText(tle.searchPlaceholder), { target: { value: text } })
  act(() => vi.advanceTimersByTime(300))
  fireEvent.click(screen.getByText(`„${text}“ als Arbeit hinzufügen`))
  act(() => vi.advanceTimersByTime(50))
  return { onChange }
}

const rateField = () => screen.getByLabelText<HTMLInputElement>(tle.newRateAria)

const addButton = () => screen.getByRole('button', { name: tle.add })

describe('TaskLineItemEditor free-text labor rate (AUT-4461)', () => {
  beforeEach(async () => {
    await initI18n()
    vi.clearAllMocks()
    vi.useFakeTimers()
    mockSuggestions([])
    mockGroupRate(null)
    vi.mocked(standardFeesApi.useAvailableStandardFees).mockReturnValue({ data: [] } as never)
    vi.mocked(laborApi.useLaborOperation).mockReturnValue({ data: null, isFetching: false } as never)
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it.each([
    ['an unrelated suggestion', [unrelated]],
    ['no suggestion', []],
  ])('WHEN free-text labor is chosen with %s and no price group THEN the rate is empty and required', (_name, labor) => {
    mockSuggestions(labor)
    const { onChange } = chooseFreeTextLabor()
    expect(screen.queryByDisplayValue('142,00')).not.toBeInTheDocument()
    const rate = rateField()
    expect(rate).toHaveValue('')
    expect(rate).toHaveAttribute('aria-required', 'true')
    expect(addButton()).toHaveAccessibleDescription(tle.addNeedsRate)
    fireEvent.keyDown(rate, { key: 'Enter' })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('WHEN hours and rate are typed THEN one add saves both', () => {
    const { onChange } = chooseFreeTextLabor()
    const rate = rateField()
    fireEvent.change(screen.getByLabelText(tle.newHoursAria), { target: { value: '1,5' } })
    fireEvent.change(rate, { target: { value: '96' } })
    fireEvent.click(addButton())
    expect(onChange.mock.calls[0]![0]).toMatchObject([{ type: 'LABOR', qty: 1.5, unitPrice: 96 }])
  })

  it('WHEN the customer has a price group THEN its rate is prefilled and named, not the suggestion rate', () => {
    mockSuggestions([unrelated])
    mockGroupRate(120)
    const { onChange } = chooseFreeTextLabor()
    const rate = rateField()
    expect(rate).toHaveValue('120,00')
    expect(screen.getByText(tle.resolvedHint.priceGroup)).toBeInTheDocument()
    fireEvent.click(addButton())
    expect(onChange.mock.calls[0]![0]).toMatchObject([{ unitPrice: 120 }])
  })

  it('WHEN the price group rate is overwritten THEN the typed rate counts and the source line goes', () => {
    mockGroupRate(120)
    const { onChange } = chooseFreeTextLabor()
    const rate = rateField()
    fireEvent.change(rate, { target: { value: '99' } })
    expect(screen.queryByText(tle.resolvedHint.priceGroup)).not.toBeInTheDocument()
    fireEvent.click(addButton())
    expect(onChange.mock.calls[0]![0]).toMatchObject([{ unitPrice: 99 }])
  })

  it('WHEN a catalog suggestion is chosen THEN it keeps its own rate', () => {
    mockSuggestions([unrelated])
    mockGroupRate(120)
    const onChange = vi.fn()
    renderWithQueryClient(<TaskLineItemEditor workshopOrderId='wo-1' taskId='task-1' lineItems={[]} readOnly={false} onLineItemsChange={onChange} />)
    fireEvent.change(screen.getByLabelText(tle.searchPlaceholder), { target: { value: 'Klima' } })
    act(() => vi.advanceTimersByTime(300))
    fireEvent.click(screen.getByText(unrelated.description))
    fireEvent.click(addButton())
    expect(onChange.mock.calls[0]![0]).toMatchObject([{ laborOperationId: 'op-1', unitPrice: 142 }])
  })
})

describe('TaskLineItemEditor fixed-price operation (AUT-4352)', () => {
  beforeEach(async () => {
    await initI18n()
    vi.clearAllMocks()
    vi.useFakeTimers()
    mockGroupRate(null)
    vi.mocked(standardFeesApi.useAvailableStandardFees).mockReturnValue({ data: [] } as never)
    vi.mocked(laborApi.useLaborOperation).mockReturnValue({ data: null, isFetching: false } as never)
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it.each([
    [49, tle.fixedPrice],
    [0, tle.freeOfCharge],
  ])('WHEN an operation with fixed price %s is added THEN it is billed once at that price', (fixedPriceNet) => {
    mockSuggestions([{ ...unrelated, standardHours: 2.5, fixedPriceNet }])
    const onChange = vi.fn()
    renderWithQueryClient(<TaskLineItemEditor workshopOrderId='wo-1' taskId='task-1' lineItems={[]} readOnly={false} onLineItemsChange={onChange} />)
    fireEvent.change(screen.getByLabelText(tle.searchPlaceholder), { target: { value: 'Klima' } })
    act(() => vi.advanceTimersByTime(300))
    fireEvent.click(screen.getByText(unrelated.description))
    fireEvent.click(addButton())
    expect(onChange.mock.calls[0]![0]).toMatchObject([{ qty: 1, unitPrice: fixedPriceNet, isFixedPrice: true, standardAw: 2.5 }])
  })

  it.each([
    [49, tle.fixedPrice],
    [0, tle.freeOfCharge],
  ])('WHEN a line has a fixed price of %s THEN it says so', (unitPrice, label) => {
    mockSuggestions([])
    renderWithQueryClient(
      <TaskLineItemEditor
        workshopOrderId='wo-1'
        taskId='task-1'
        lineItems={[{ id: 'l1', type: 'LABOR', itemNo: 'AU', description: 'Abgastest', qty: 1, unitPrice, standardAw: 0.5, isFixedPrice: true }]}
        readOnly
        onLineItemsChange={vi.fn()}
      />,
    )
    expect(screen.getByText(label)).toBeInTheDocument()
  })
})
