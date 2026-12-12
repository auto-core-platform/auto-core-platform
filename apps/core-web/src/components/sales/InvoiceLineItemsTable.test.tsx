import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { InvoiceLineItemsTable } from './InvoiceLineItemsTable'
import type { InvoiceEditorItem } from '@/hooks/useInvoiceEditor'
import { deSales } from '@/test/de-sales'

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
    expect(props.onAddItem).toHaveBeenCalled()
  })

  it('shows validation errors, percentage and fixed discounts and a negative total', () => {
    renderTable([
      line({ description: '', quantity: 0, tax_rate: 7 }),
      line({ tempId: 't2', line_discount_type: 'PERCENTAGE', line_discount_value: 10 }),
      line({ tempId: 't3', line_discount_type: 'FLAT_AMOUNT', line_discount_value: 5 }),
      line({ tempId: 't4', unit_price: -1000 }),
    ])
    expect(screen.getAllByRole('alert').length).toBeGreaterThanOrEqual(3)
    expect(screen.getByTestId('invoice-line-discount-1')).toHaveTextContent('10 %')
    expect(screen.getByTestId('invoice-line-discount-2')).toBeInTheDocument()
  })
})
