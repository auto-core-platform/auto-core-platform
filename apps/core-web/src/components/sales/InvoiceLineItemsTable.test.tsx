import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ComponentProps } from 'react'
import { InvoiceLineItemsTable } from './InvoiceLineItemsTable'
import type { InvoiceEditorItem } from '@/hooks/useInvoiceEditor'
import { deSales } from '@/test/de-sales'
import { openMoreMenu } from '@/test/more-menu'
import { formatCurrency } from '@/lib/utils'

const labels = deSales.invoiceEditor.lineItemsTable
const REMOVE = deSales.orders.create.removeLineAction
const lineMenu = (position: number) => deSales.orders.detail.lineMenu.replace('{{label}}', `Position ${position}`)
const taxColumn = () => screen.queryByRole('columnheader', { name: deSales.orders.create.columns.tax })
/** Cells of a line, without the names that only a phone shows. */
const cells = (row: number) =>
  within(screen.getAllByRole('row')[row]).getAllByRole('cell').map((cell) => cell.textContent?.replace(/\s/g, ' '))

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

function renderTable(items: InvoiceEditorItem[], more: Partial<ComponentProps<typeof InvoiceLineItemsTable>> = {}) {
  const props = {
    onUpdateItem: vi.fn(),
    onRemoveItem: vi.fn(),
    onOpenPartSearch: vi.fn(),
    onAddItem: vi.fn(),
    ...more,
  }
  render(<InvoiceLineItemsTable items={items} allowedTaxRates={[20, 10, 0]} {...props} />)
  return props
}

describe('InvoiceLineItemsTable', () => {
  afterEach(cleanup)

  it('WHEN only one line is left THEN its menu does not remove it and says why', async () => {
    const props = renderTable([line()])
    openMoreMenu(lineMenu(1))
    const remove = await screen.findByRole('menuitem', { name: new RegExp(REMOVE) })
    expect(remove).toHaveAttribute('aria-disabled', 'true')
    expect(remove).toHaveTextContent(labels.lastLineHint)
    fireEvent.click(remove)
    expect(props.onRemoveItem).not.toHaveBeenCalled()
  })

  it('WHEN a line is removed in its menu THEN that line goes, and no hint stands there', async () => {
    const props = renderTable([line(), line({ tempId: 't2', description: 'Bremse', sku: null })])
    openMoreMenu(lineMenu(2))
    const remove = await screen.findByRole('menuitem', { name: REMOVE })
    expect(remove).not.toHaveTextContent(labels.lastLineHint)
    fireEvent.click(remove)
    await waitFor(() => expect(props.onRemoveItem).toHaveBeenCalledWith(1))
  })

  it.each([
    ['description', 'Neu', { description: 'Neu' }],
    // An invoice line is one line of text.
    ['description', 'Neu \n Teil 2', { description: 'Neu Teil 2' }],
    ['quantity', '3', { quantity: 3 }],
    ['price', '4.5', { unit_price: 4.5 }],
    ['tax', '10', { tax_rate: 10 }],
  ])('WHEN %s is changed to %j THEN only that field of the line changes', (field, value, change) => {
    const props = renderTable([line(), line({ tempId: 't2', tax_rate: 0 })])
    fireEvent.change(document.getElementById(`line-0-${field}`)!, { target: { value } })
    expect(props.onUpdateItem).toHaveBeenCalledWith(0, change)
    expect(props.onUpdateItem).toHaveBeenCalledTimes(1)
  })

  it('WHEN Enter is pressed in a description THEN no line break is typed', () => {
    renderTable([line()])
    // `false`: the default of the key was prevented.
    expect(fireEvent.keyDown(document.getElementById('line-0-description')!, { key: 'Enter' })).toBe(false)
  })

  it('WHEN a line has a part number THEN it stands below the description, else nothing', () => {
    renderTable([line(), line({ tempId: 't2', sku: null })])
    expect(screen.getByTestId('invoice-line-sku-0')).toHaveTextContent('SKU-1')
    expect(screen.queryByTestId('invoice-line-sku-1')).not.toBeInTheDocument()
  })

  it.each([
    ['all lines have one rate', [20, 20], false],
    ['the lines have different rates', [20, 10], true],
    ['the one rate is not allowed any more', [7, 7], true],
  ])('WHEN %s THEN the VAT column shows: %#', (_case, rates, shows) => {
    renderTable(rates.map((tax_rate, index) => line({ tempId: `t${index}`, tax_rate })))
    expect(taxColumn() !== null).toBe(shows)
    expect(document.getElementById('line-0-tax') !== null).toBe(shows)
  })

  it('WHEN all lines have one rate THEN the menu of a line shows it and changes it', async () => {
    const props = renderTable([line(), line({ tempId: 't2' })])
    openMoreMenu(lineMenu(1))
    expect((await screen.findAllByRole('menuitemradio')).map((rate) => [rate.textContent, rate.getAttribute('aria-checked')])).toEqual([
      ['20 %', 'true'],
      ['10 %', 'false'],
      ['0 %', 'false'],
    ])
    fireEvent.click(screen.getByRole('menuitemradio', { name: '10 %' }))
    expect(props.onUpdateItem).toHaveBeenCalledWith(0, { tax_rate: 10 })
  })

  it('WHEN a stored rate is not allowed any more THEN it stays visible but cannot be picked again', () => {
    renderTable([line({ tax_rate: 7 })])
    const select = screen.getByLabelText(deSales.orders.create.taxRateAria.replace('{{index}}', '1'))
    expect(select).toHaveValue('7')
    expect(screen.getByRole('option', { name: '7 %' })).toBeDisabled()
    expect(screen.getByRole('option', { name: '20 %' })).toBeEnabled()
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

  it.each([
    ['one line far below zero', [-1000, 10], null, true],
    ['lines that cancel each other out', [276.78, 20.08, -296.86], null, false],
    ['a discount on the whole invoice down to 0', [10], { type: 'PERCENTAGE' as const, value: 100 }, false],
  ])('WHEN the draft has %s THEN the warning about a total below zero shows: %#', (_case, prices, globalDiscount, warns) => {
    renderTable(prices.map((unit_price, index) => line({ tempId: `t${index}`, quantity: 1, unit_price })), { globalDiscount })
    expect(screen.queryByText(labels.errors.totalNegative) !== null).toBe(warns)
  })

  it.each([
    ['1.5 x 3.63', { quantity: 1.5, unit_price: 3.63 }, '5,45'],
    ['49.95 less 10 %', { quantity: 1, unit_price: 49.95, line_discount_type: 'PERCENTAGE' as const, line_discount_value: 10 }, '44,95'],
    ['two at 10 less 5.00', { line_discount_type: 'FLAT_AMOUNT' as const, line_discount_value: 5 }, '15,00'],
    ['a deduction', { quantity: 1, unit_price: -26201 }, '-26.201,00'],
  ])('WHEN a line is %s THEN its total is the net after the discount', (_case, overrides, total) => {
    renderTable([line(overrides)])
    expect(cells(1).at(-2)).toMatch(new RegExp(`${total.replace(/\./g, '\\.')}$`))
  })

  it('WHEN the draft is read-only THEN the lines are text with their discounts, without any control', () => {
    renderTable(
      [
        line({ line_discount_type: 'PERCENTAGE', line_discount_value: '10.00' }),
        line({ tempId: 't2', quantity: 1.5, line_discount_type: 'FLAT_AMOUNT', line_discount_value: 5 }),
        line({ tempId: 't3' }),
      ],
      { readOnly: true },
    )
    const discountOf = (row: number) => cells(row)[4]
    expect(discountOf(1)).toMatch(/−10 %$/)
    expect(discountOf(2)).toMatch(new RegExp(`${formatCurrency(-5).replace(/\s/g, ' ')}$`))
    expect(discountOf(3)).toMatch(/–$/)
    expect(cells(1)[1]).toBe('ÖlfilterSKU-1')
    expect(cells(2)[2]).toMatch(/1,5$/)
    expect(cells(1).at(-1)).toMatch(/18,00$/)
    for (const role of ['textbox', 'combobox', 'button'] as const) expect(screen.queryByRole(role)).not.toBeInTheDocument()
  })

  it.each([[[20, 20], false], [[20, 10], true]])('WHEN a read-only draft has the rates %j THEN the VAT column shows: %s', (rates, shows) => {
    renderTable(rates.map((tax_rate, index) => line({ tempId: `t${index}`, tax_rate })), { readOnly: true })
    expect(taxColumn() !== null).toBe(shows)
    if (shows) expect(cells(2)[5]).toMatch(/10 %$/)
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
