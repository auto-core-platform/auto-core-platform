import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SupplierEInvoiceComparisonLine } from '@/api/supplier-e-invoices'
import type { UnbilledReceiptItem } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import de from '../../../../../../locales/de/finance.json'
import type { BillLine } from '../types'
import { EInvoiceLineAssignment, EInvoiceTaxNote } from './EInvoiceLineAssignment'

registerGermanUiForTests()

const texts = de.purchaseBills.eInvoice.line

const item = (id: string, change: Partial<UnbilledReceiptItem> = {}): UnbilledReceiptItem => ({
  purchaseOrderItemId: id,
  purchaseOrderId: `order-${id}`,
  purchaseOrderNumber: `BO-${id}`,
  siteName: null,
  catalogItemId: `part-${id}`,
  catalogItemName: 'Ölfilter',
  quantityReceived: 4,
  quantityInvoiced: 0,
  quantityPending: 4,
  quantityAwaited: 0,
  lastUnitCost: 8,
  priceEstimated: false,
  deliveryNoteNumbers: [],
  quantityBilledElsewhere: 0,
  deliveries: [],
  unit: 'pcs',
  ...change,
})

const openLine: BillLine = {
  tempId: 'line-1',
  source: 'manual',
  description: 'Ölfilter',
  quantity: 1,
  unitCost: 96,
  taxRate: 20,
  taxCode: 'DOMESTIC',
  eInvoiceLineNo: 1,
  assignmentOpen: true,
}

const comparison = (change: Partial<SupplierEInvoiceComparisonLine>): SupplierEInvoiceComparisonLine => ({
  lineNo: 1,
  reason: 'SEVERAL',
  candidateItemIds: ['1', '2'],
  fileQuantity: '1',
  fileUnitCode: 'H87',
  fileNetAmount: '96.00',
  deliveredQuantity: null,
  orderedUnitPrice: null,
  tax: null,
  ...change,
})

function renderLine(
  line: Partial<BillLine>,
  change: Partial<SupplierEInvoiceComparisonLine> | null,
  { isLoading = false, items = [item('3'), item('1'), item('2')] } = {},
) {
  const onChange = vi.fn()
  render(
    <EInvoiceLineAssignment
      line={{ ...openLine, ...line }}
      comparison={change ? comparison(change) : undefined}
      isLoading={isLoading}
      items={items}
      onChange={onChange}
    />,
  )
  return { onChange, select: screen.getByRole('combobox') as HTMLSelectElement }
}

describe('order line of an e-invoice line (AUT-4302)', () => {
  it('WHEN two order lines fit THEN both come first, none is chosen and the reason is named', () => {
    const { select } = renderLine({}, {})

    expect(select.value).toBe('')
    expect(select.selectedOptions[0]).toHaveTextContent(texts.choose)
    expect(screen.getByTestId('e-invoice-line-reason')).toHaveTextContent(texts.reason.SEVERAL)
    const candidates = within(screen.getByRole('group', { name: texts.candidates })).getAllByRole('option')
    expect(candidates.map((option) => (option as HTMLOptionElement).value)).toEqual(['1', '2'])
    const others = within(screen.getByRole('group', { name: texts.others })).getAllByRole('option')
    expect(others.map((option) => (option as HTMLOptionElement).value)).toEqual(['3'])
  })

  it('WHEN an order line is chosen THEN the price of the file stays and the order price is only compared', () => {
    const { onChange, select } = renderLine({}, {})
    fireEvent.change(select, { target: { value: '2' } })

    expect(onChange).toHaveBeenCalledWith({
      source: 'receipt',
      receiptId: 'order-2',
      receiptNumber: 'BO-2',
      catalogItemId: 'part-2',
      purchaseOrderItemId: '2',
      orderUnitCost: 8,
      assignmentOpen: false,
    })
  })

  it('WHEN "without order" is chosen THEN the line is settled without an order line', () => {
    const { onChange, select } = renderLine({}, {})
    fireEvent.change(select, { target: { value: 'without' } })

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'manual', purchaseOrderItemId: undefined, assignmentOpen: false }),
    )
  })

  it.each(['UNIT', 'SEVERAL'] as const)('WHEN the unit is unknown and the reason is %s THEN the quantity comes before the order line', (reason) => {
    const { onChange, select } = renderLine({}, { reason, candidateItemIds: ['1'], fileUnitCode: 'CT' })

    expect(screen.getByText('Laut Datei: 1 CT')).toBeInTheDocument()
    expect(within(select).getAllByRole('option', { name: /BO-/ })[0]).toBeDisabled()

    fireEvent.change(screen.getByLabelText(texts.unitQuantity), { target: { value: '12' } })
    expect(within(select).getAllByRole('option', { name: /BO-/ })[0]).toBeEnabled()
    fireEvent.change(select, { target: { value: '1' } })

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ purchaseOrderItemId: '1', quantity: 12, unitCost: 8, assignmentOpen: false }),
    )
  })

  it('WHEN a line settled without order gets an order line in another unit THEN it is linked only with a quantity', () => {
    const { onChange, select } = renderLine({ assignmentOpen: false }, { reason: null, fileUnitCode: 'CT' })
    fireEvent.focus(select)
    fireEvent.change(select, { target: { value: '1' } })

    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByTestId('e-invoice-line-reason')).toHaveTextContent(texts.reason.UNIT)
    fireEvent.change(screen.getByLabelText(texts.unitQuantity), { target: { value: '12' } })
    fireEvent.change(select, { target: { value: '1' } })

    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ purchaseOrderItemId: '1', quantity: 12, unitCost: 8 }))
  })

  it('WHEN the order line changes back to the unit of the file THEN the quantity of the file counts again', () => {
    const { onChange, select } = renderLine(
      { assignmentOpen: false, purchaseOrderItemId: '1', quantity: 5, unitCost: 19.2 },
      { reason: null, fileQuantity: '2' },
      { items: [item('1', { unit: 'l' }), item('2', { unit: 'Stk' })] },
    )
    fireEvent.focus(select)
    fireEvent.change(select, { target: { value: '2' } })

    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ purchaseOrderItemId: '2', quantity: 2, unitCost: 48 }))
  })

  it('WHEN the line goes from another unit over "without order" THEN the quantity of the file counts again', () => {
    const { onChange, select } = renderLine(
      { assignmentOpen: false, purchaseOrderItemId: '1', quantity: 5, unitCost: 19.2 },
      { reason: null, fileQuantity: '2' },
      { items: [item('1', { unit: 'l' }), item('2')] },
    )
    fireEvent.change(select, { target: { value: 'without' } })

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ purchaseOrderItemId: undefined, quantity: 2, unitCost: 48, assignmentOpen: false }),
    )
  })

  it('WHEN the unit of the order line fits THEN "without order" keeps the quantity of the line', () => {
    const { onChange, select } = renderLine(
      { assignmentOpen: false, purchaseOrderItemId: '2', quantity: 3 },
      { reason: null, fileQuantity: '2' },
    )
    fireEvent.change(select, { target: { value: 'without' } })

    expect(onChange.mock.lastCall?.[0]).not.toHaveProperty('quantity')
  })

  it('WHEN the comparison is loading THEN no order line can be chosen', () => {
    const { select } = renderLine({}, null, { isLoading: true })

    for (const option of within(select).getAllByRole('option', { name: /BO-/ })) expect(option).toBeDisabled()
    expect(screen.queryByLabelText(texts.unitQuantity)).not.toBeInTheDocument()
  })

  it('WHEN the comparison could not be read THEN the quantity is asked and spreads the amount of the line', () => {
    const { onChange, select } = renderLine({}, null)

    expect(within(select).getAllByRole('option', { name: /BO-/ })[0]).toBeDisabled()
    fireEvent.change(screen.getByLabelText(texts.unitQuantity), { target: { value: '12' } })
    fireEvent.change(select, { target: { value: '1' } })

    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ purchaseOrderItemId: '1', quantity: 12, unitCost: 8 }))
  })

  it('WHEN the line is assigned THEN its order is shown without a reason', () => {
    const { select } = renderLine({ assignmentOpen: false, purchaseOrderItemId: '9', receiptNumber: 'BO-9' }, {})

    expect(select.selectedOptions[0]).toHaveTextContent('BO-9')
    expect(screen.queryByTestId('e-invoice-line-reason')).not.toBeInTheDocument()
  })

  it('WHEN the tax of the file is not the expected one THEN both are named', () => {
    render(
      <EInvoiceTaxNote
        tax={{ fileCode: 'DOMESTIC', fileRate: '20', expectedCode: 'INTRA_COMMUNITY', expectedRate: '0' }}
      />,
    )

    const { DOMESTIC, INTRA_COMMUNITY } = de.purchaseBills.taxCode
    expect(screen.getByTestId('e-invoice-tax-note')).toHaveTextContent(
      `Laut Datei ${DOMESTIC} 20 %, erwartet ${INTRA_COMMUNITY} 0 %`,
    )
  })
})
