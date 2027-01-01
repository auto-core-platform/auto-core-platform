import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as workshopApi from '@/api/workshop'
import * as laborApi from '@/api/labor'
import * as pricingApi from '@/api/parts-pricing'
import * as standardFeesApi from '@/api/standard-fees'
import { toast } from 'sonner'
import { initI18n } from '@/lib/i18n'
import { deWorkshop } from '@/test/de-workshop'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import { TaskLineItemEditorOnPage as TaskLineItemEditor } from '@/test/task-line-editor-on-page'
import type { TaskLineItem } from './TaskLineItemEditor'

const tle = deWorkshop.taskLineEditor

vi.mock('@/api/workshop')
vi.mock('@/api/labor')
vi.mock('@/api/parts-pricing')
vi.mock('@/api/standard-fees')
// Removing a part that is on order has its own tests (features/part-cancellations).
vi.mock('./useOnOrderPartLineRemoval', () => ({
  useOnOrderPartLineRemoval: () => ({
    remove: (_lineId: string, proceed: () => void) => proceed(),
    dialog: { parts: [], wish: 'CANCEL', onWishChange: () => {}, onClose: () => {}, onConfirm: () => {} },
  }),
}))

const feeLine: TaskLineItem = {
  id: 'l1', type: 'FEE', itemNo: 'Altöl', description: 'Altöl', qty: 1, unitPrice: 5,
}

function renderEditor(lineItems: TaskLineItem[] = []) {
  const onChange = vi.fn()
  renderWithQueryClient(
    <TaskLineItemEditor workshopOrderId='wo-1' taskId='task-1' lineItems={lineItems} readOnly={false} onLineItemsChange={onChange} />,
  )
  return onChange
}

function chooseFreeTextFee(text = 'Altöl') {
  fireEvent.change(screen.getByLabelText(tle.searchPlaceholder), { target: { value: text } })
  act(() => vi.advanceTimersByTime(300))
  fireEvent.click(screen.getByText(`„${text}“ als Gebühr hinzufügen`))
  act(() => vi.advanceTimersByTime(50))
  return screen.getByLabelText<HTMLInputElement>(tle.newPriceAria)
}

const add = () => fireEvent.click(screen.getByRole('button', { name: tle.add }))

describe('TaskLineItemEditor prices (AUT-4066)', () => {
  beforeEach(async () => {
    await initI18n()
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.mocked(workshopApi.useCatalogSearch).mockReturnValue({ data: { labor: [], parts: [] }, isFetching: false } as never)
    vi.mocked(laborApi.useLaborOperation).mockReturnValue({ data: null, isFetching: false } as never)
    vi.mocked(standardFeesApi.useAvailableStandardFees).mockReturnValue({ data: [] } as never)
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('WHEN a free-text line is chosen THEN the empty price field has the focus', () => {
    renderEditor()
    const price = chooseFreeTextFee()
    expect(price).toHaveValue('')
    expect(price).toHaveFocus()
  })

  it('WHEN a price is typed and Enter pressed THEN the line carries it', () => {
    const onChange = renderEditor()
    const price = chooseFreeTextFee()
    fireEvent.change(price, { target: { value: '12,50' } })
    fireEvent.keyDown(price, { key: 'Enter' })
    expect(onChange.mock.calls[0]![0]).toMatchObject([{ type: 'FEE', unitPrice: 12.5 }])
  })

  it('WHEN the price stays empty THEN the line is added free of charge', () => {
    const onChange = renderEditor()
    chooseFreeTextFee()
    add()
    expect(onChange.mock.calls[0]![0]).toMatchObject([{ unitPrice: 0 }])
  })

  it('WHEN the price is unreadable THEN an error shows and nothing is added', () => {
    const onChange = renderEditor()
    fireEvent.change(chooseFreeTextFee(), { target: { value: 'abc' } })
    add()
    expect(screen.getByRole('alert')).toHaveTextContent(tle.error.notANumber)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('WHEN the same text is added with another price THEN it becomes its own line', () => {
    const onChange = renderEditor([feeLine])
    fireEvent.change(chooseFreeTextFee(), { target: { value: '8' } })
    add()
    expect(onChange.mock.calls[0]![0]).toMatchObject([{ qty: 1, unitPrice: 5 }, { qty: 1, unitPrice: 8 }])
  })

  it('WHEN a stored part was priced by a group THEN its row names group and rule', () => {
    renderEditor([
      { ...feeLine, type: 'PART', priceSource: 'GROUP_RULE', priceGroupCode: 'WERK', priceRuleName: 'Bremsen' },
    ])
    expect(screen.getByTestId('parts-price-note')).toHaveTextContent(/WERK · Bremsen/)
  })

  it('WHEN a line is at 0 or below cost THEN its row says so, without the purchase price', () => {
    renderEditor([
      { ...feeLine, unitPrice: 0 },
      { id: 'l2', type: 'PART', itemNo: 'OF-1', description: 'Ölfilter', qty: 1, unitPrice: 1, belowCost: true },
      { ...feeLine, id: 'l3', itemNo: 'ok' },
      // A package text item is never priced: no hint.
      { ...feeLine, id: 'l4', itemNo: 'TEXT', description: 'Hinweis zum Paket', unitPrice: 0, packageVersionId: 'pv-1' },
    ])
    expect(screen.getAllByText(tle.noPrice)).toHaveLength(1)
    expect(screen.getAllByText(tle.belowCost)).toHaveLength(1)
  })

  it('WHEN "Ohne Preis" is chosen THEN the price field of that line has the focus', () => {
    renderEditor([{ ...feeLine, unitPrice: 0 }])
    fireEvent.click(screen.getByRole('button', { name: tle.enterPriceAria.replace('{{name}}', 'Altöl') }))
    expect(screen.getByLabelText(tle.unitPriceAria.replace('{{name}}', 'Altöl'))).toHaveFocus()
  })
})

describe('TaskLineItemEditor same part again (AUT-4074)', () => {
  const stored: TaskLineItem = {
    id: 'p1', type: 'PART', itemNo: 'OF-1025', description: 'Ölfilter', qty: 1, unitPrice: 10, catalogItemId: 'cat-1',
  }
  const part = (retailPrice: number) => ({
    id: 'cat-1', catalogItemId: null, supplierPartNumber: 'OF-1025', brand: 'Mann', description: 'Ölfilter',
    retailPrice, quantityOnHand: 14, quantityFree: 14,
  })

  beforeEach(async () => {
    await initI18n()
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.mocked(laborApi.useLaborOperation).mockReturnValue({ data: null, isFetching: false } as never)
    vi.mocked(standardFeesApi.useAvailableStandardFees).mockReturnValue({ data: [] } as never)
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  function addPart(retailPrice: number, lineItems: TaskLineItem[]) {
    vi.mocked(workshopApi.useCatalogSearch).mockReturnValue({
      data: { labor: [], parts: [part(retailPrice)] },
      isFetching: false,
    } as never)
    const onChange = renderEditor(lineItems)
    fireEvent.change(screen.getByLabelText(tle.searchPlaceholder), { target: { value: 'OF-1025' } })
    act(() => vi.advanceTimersByTime(300))
    fireEvent.click(screen.getByRole('option', { name: /frei|free/ }))
    act(() => vi.advanceTimersByTime(50))
    add()
    return onChange
  }

  it('WHEN the price is the same THEN the quantity rises and a toast says so', () => {
    const success = vi.spyOn(toast, 'success')
    const onChange = addPart(10, [stored])
    expect(onChange).toHaveBeenCalledWith([{ ...stored, qty: 2 }])
    expect(success).toHaveBeenCalledWith(tle.mergedQty.replace('{{qty}}', '2'))
    // The quantity grows for a moment, but not for users who want less motion.
    expect(document.querySelector('.animate-quantity-pop-slow')).toHaveClass('motion-reduce:animate-none')
    act(() => vi.advanceTimersByTime(500))
    expect(document.querySelector('.animate-quantity-pop-slow')).toBeNull()
  })

  it('WHEN the list price differs THEN a second line keeps the list price and no toast shows', () => {
    const success = vi.spyOn(toast, 'success')
    const onChange = addPart(85, [stored])
    expect(onChange).toHaveBeenCalledWith([stored, expect.objectContaining({ qty: 1, unitPrice: 85 })])
    expect(success).not.toHaveBeenCalled()
  })

  it('WHEN the task has another payer THEN the price is asked for that payer and the same server price merges', async () => {
    vi.mocked(pricingApi.resolvePartsPrices).mockResolvedValue([
      { catalog_item_id: 'cat-1', unit_price: '100.00', discount_percent: '0', price_source: 'COMMON_PRICE' } as never,
    ])
    vi.mocked(workshopApi.useCatalogSearch).mockReturnValue({
      data: { labor: [], parts: [{ ...part(125), catalogItemId: 'cat-1' }] },
      isFetching: false,
    } as never)
    const saved = { ...stored, unitPrice: 100 }
    const onChange = vi.fn()
    renderWithQueryClient(
      <TaskLineItemEditor
        workshopOrderId='wo-1'
        taskId='task-1'
        taskCostBearer='GOODWILL'
        lineItems={[saved]}
        readOnly={false}
        onLineItemsChange={onChange}
      />,
    )
    fireEvent.change(screen.getByLabelText(tle.searchPlaceholder), { target: { value: 'OF-1025' } })
    act(() => vi.advanceTimersByTime(300))
    fireEvent.click(screen.getByRole('option', { name: /frei|free/ }))
    await act(() => vi.advanceTimersByTimeAsync(50))
    add()
    expect(pricingApi.resolvePartsPrices).toHaveBeenCalledWith(
      expect.objectContaining({ cost_bearer: 'GOODWILL', part_ids: ['cat-1'] }),
    )
    expect(onChange).toHaveBeenCalledWith([{ ...saved, qty: 2 }])
  })
})
