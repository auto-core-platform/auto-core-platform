import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { InvoiceLineItemsTable } from './InvoiceLineItemsTable'
import type { InvoiceEditorItem } from '@/hooks/useInvoiceEditor'
import { deSales } from '@/test/de-sales'
import { formatCurrency } from '@/lib/utils'

const labels = deSales.invoiceEditor.lineItemsTable

function line(overrides: Partial<InvoiceEditorItem> = {}): InvoiceEditorItem {
  return {
    tempId: 't1',
    catalog_item_id: 'cat-1',
    sku: 'SKU-1',
    description: 'Ölfilter',
    quantity: 2,
    unit_price: 10,
    tax_rate: 20,
    ...overrides,
  }
}

function renderTable(items: InvoiceEditorItem[], handlers: Partial<Record<string, ReturnType<typeof vi.fn>>> = {}) {
  const props = {
    onUpdateItem: vi.fn(),
    onRemoveItem: vi.fn(),
    onOpenPartSearch: vi.fn(),
    onAddItem: vi.fn(),
    ...handlers,
  }
  render(<InvoiceLineItemsTable items={items} allowedTaxRates={[20, 10, 0]} {...props} />)
  return props
}

describe('InvoiceLineItemsTable', () => {
  afterEach(cleanup)

  it('disables removal and shows the hint when only one line is left', () => {
    const props = renderTable([line()])
    const remove = screen.getByRole('button', { name: labels.removeLineAria.replace('{{index}}', '1') })
    expect(remove).toBeDisabled()
    expect(screen.getByTestId('invoice-last-line-hint')).toBeInTheDocument()
    fireEvent.click(remove)
    expect(props.onRemoveItem).not.toHaveBeenCalled()
  })

  it('removes the clicked line and edits fields when several lines exist', () => {
    const props = renderTable([line(), line({ tempId: 't2', description: 'Bremse', sku: null })])
    expect(screen.queryByTestId('invoice-last-line-hint')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: labels.removeLineAria.replace('{{index}}', '2') }))
    expect(props.onRemoveItem).toHaveBeenCalledWith(1)

    fireEvent.change(document.getElementById('line-0-description')!, { target: { value: 'Neu' } })
    expect(props.onUpdateItem).toHaveBeenCalledWith(0, { description: 'Neu' })
    fireEvent.change(document.getElementById('line-0-quantity')!, { target: { value: '3' } })
    expect(props.onUpdateItem).toHaveBeenCalledWith(0, { quantity: 3 })
    fireEvent.change(document.getElementById('line-0-price')!, { target: { value: '4.5' } })
    expect(props.onUpdateItem).toHaveBeenCalledWith(0, { unit_price: 4.5 })
    fireEvent.change(document.getElementById('line-0-tax')!, { target: { value: '10' } })
    expect(props.onUpdateItem).toHaveBeenCalledWith(0, { tax_rate: 10 })
    expect(screen.getByTestId('invoice-line-sku-0')).toHaveTextContent('SKU-1')
  })

  it('opens the part search and adds a line', () => {
    const props = renderTable([line(), line({ tempId: 't2' })])
    fireEvent.click(screen.getByRole('button', { name: labels.searchPartAria.replace('{{index}}', '1') }))
    expect(props.onOpenPartSearch).toHaveBeenCalledWith(0)
    fireEvent.click(screen.getByRole('button', { name: new RegExp(labels.addLine) }))
    expect(props.onAddItem).toHaveBeenCalledTimes(1)
  })

  it.each([
    { name: 'empty description', overrides: { description: '' }, text: labels.errors.description },
    { name: 'zero quantity', overrides: { quantity: 0 }, text: labels.errors.quantity },
    { name: 'tax rate that is not allowed', overrides: { tax_rate: 7 }, text: labels.errors.taxRate },
  ])('flags a line with $name', ({ overrides, text }) => {
    renderTable([line(overrides), line({ tempId: 't2' })])
    expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toEqual([text])
  })

  it('shows a percentage and a flat discount with their amounts', () => {
    renderTable([
      line({ line_discount_type: 'PERCENTAGE', line_discount_value: 10 }),
      line({ tempId: 't2', line_discount_type: 'FLAT_AMOUNT', line_discount_value: 5 }),
    ])
    expect(screen.getByTestId('invoice-line-discount-0')).toHaveTextContent(labels.discountLine.replace('{{value}}', '10 %'))
    const flat = screen.getByTestId('invoice-line-discount-1').textContent ?? ''
    expect(flat.replace(/\s/g, ' ')).toBe(labels.discountLine.replace('{{value}}', formatCurrency(5)).replace(/\s/g, ' '))
  })

  it('warns when the total of the lines is negative', () => {
    renderTable([line({ tempId: 't1', unit_price: -1000 }), line({ tempId: 't2' })])
    expect(screen.getByText(labels.errors.totalNegative)).toBeInTheDocument()
  })

  it('sets, changes and removes a line discount (AUT-3341)', () => {
    const props = renderTable([line({ line_discount_type: 'PERCENTAGE', line_discount_value: '10.00' })])
    const field = screen.getByLabelText(labels.discountAria.replace('{{index}}', '1'))
    expect(field).toHaveValue('10,00')
    fireEvent.change(field, { target: { value: '5' } })
    expect(props.onUpdateItem).toHaveBeenLastCalledWith(0, { line_discount_type: 'PERCENTAGE', line_discount_value: 5 })
    fireEvent.change(field, { target: { value: '' } })
    expect(props.onUpdateItem).toHaveBeenLastCalledWith(0, { line_discount_type: 'PERCENTAGE', line_discount_value: '' })
    fireEvent.change(screen.getByLabelText(labels.discountTypeAria.replace('{{index}}', '1')), { target: { value: 'FLAT_AMOUNT' } })
    expect(props.onUpdateItem).toHaveBeenLastCalledWith(0, expect.objectContaining({ line_discount_type: 'FLAT_AMOUNT' }))
  })

  it('refuses a discount on a deduction line at the field (AUT-3341)', () => {
    renderTable([line(), line({ tempId: 't2', unit_price: -5, line_discount_type: 'PERCENTAGE', line_discount_value: 10 })])
    expect(screen.getByRole('alert')).toHaveTextContent(deSales.invoiceEditor.discountErrors.deduction)
  })

  it.each([
    ['PERCENTAGE', 101, deSales.invoiceEditor.discountErrors.percent],
    ['FLAT_AMOUNT', 20.01, deSales.invoiceEditor.discountErrors.amount.replace('{{max}}', formatCurrency(20))],
  ] as const)('refuses a %s discount of %d at the field', (type, value, message) => {
    renderTable([line({ line_discount_type: type, line_discount_value: value })])
    expect(screen.getByRole('alert')).toHaveTextContent(message.replace(/\u00a0/g, ' '))
    expect(screen.getByLabelText(labels.discountAria.replace('{{index}}', '1'))).toHaveAttribute('aria-invalid', 'true')
  })
})
