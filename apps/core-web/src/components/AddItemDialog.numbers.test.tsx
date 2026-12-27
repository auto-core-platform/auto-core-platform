import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { lookupInventorySku, useInventory } from '@/api/inventory'
import { deInventory } from '@/test/de-inventory'
import { AddItemDialog } from './AddItemDialog'
import { describeAddItemFieldErrors, type AddItemDraft } from './add-item-form'

vi.mock('@/api/inventory', () => ({ lookupInventorySku: vi.fn(), useInventory: vi.fn() }))
vi.mock('@/api/locations', () => ({ useLocations: () => ({ data: [] }) }))
vi.mock('@/api/useFinance', () => ({ useRevenueGroups: () => ({ data: [], isLoading: false, isError: false }) }))
vi.mock('@/api/margin-rules', () => ({ useRetailSuggestion: () => ({ data: undefined }) }))
vi.mock('@/components/BrandCombobox', () => ({ BrandCombobox: () => null }))

const t = deInventory.itemNumbers
const onCreate = vi.fn()

function searchResult(rows: Array<{ id: string; sku: string; name: string }>, isError = false) {
  vi.mocked(useInventory).mockReturnValue({ data: { data: rows }, isError, isFetching: false } as unknown as ReturnType<typeof useInventory>)
}

function renderDialog(draft?: AddItemDraft) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const dialog = (next?: AddItemDraft) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <AddItemDialog onCreate={onCreate} draft={next} />
      </MemoryRouter>
    </QueryClientProvider>
  )
  const view = render(dialog(draft))
  if (!draft) open()
  return { reopen: (next: AddItemDraft) => view.rerender(dialog(next)) }
}

const open = () => fireEvent.click(screen.getByRole('button'))

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const submit = () => fireEvent.click(screen.getByRole('button', { name: deInventory.addItemDialog.submit }))

function fillRequired() {
  type(deInventory.addItemDialog.sku, 'NEW-1')
  type(deInventory.addItemDialog.name, 'Ölfilter')
  type(deInventory.addItemDialog.costPrice, '4')
  type(deInventory.addItemDialog.retailPrice, '9')
}

describe('AddItemDialog further numbers (AUT-3132)', () => {
  beforeEach(() => {
    searchResult([])
    vi.mocked(lookupInventorySku).mockResolvedValue({ itemId: null, similar: [] })
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('WHEN EAN, OE numbers and successor are entered THEN the create sends them', async () => {
    searchResult([{ id: 'next-1', sku: 'OF-2000', name: 'Ölfilter neu' }])
    renderDialog()
    fillRequired()
    type(t.ean, ' 4006381333931 ')
    type(t.oem, '04E 115 561 H')
    fireEvent.keyDown(screen.getByLabelText(t.oem), { key: 'Enter' })
    type(t.oem, 'ABC-1')
    fireEvent.click(screen.getByRole('button', { name: t.addOem }))
    fireEvent.click(screen.getByRole('button', { name: t.removeOem.replace('{{number}}', 'ABC-1') }))
    type(t.oem, 'NOCH-OFFEN')
    type(t.successor, 'OF-2')
    fireEvent.click(await screen.findByRole('button', { name: /OF-2000/ }))
    submit()

    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        ean: '4006381333931',
        oem_numbers: ['04E 115 561 H', 'NOCH-OFFEN'],
        superseded_by_id: 'next-1',
      }),
    )
  })

  it('WHEN the fields stay empty THEN the create sends none of them', () => {
    renderDialog()
    fillRequired()
    submit()

    const payload = onCreate.mock.calls[0]?.[0]
    expect(payload).not.toHaveProperty('ean')
    expect(payload).not.toHaveProperty('oem_numbers')
    expect(payload).not.toHaveProperty('superseded_by_id')
  })

  it('WHEN a scanner sends Enter in the EAN field THEN the dialog is not saved', () => {
    renderDialog()
    fillRequired()
    type(t.ean, '4006381333931')
    // fireEvent returns false when the default (the implicit form submit) was prevented.
    expect(fireEvent.keyDown(screen.getByLabelText(t.ean), { key: 'Enter' })).toBe(false)
    expect(fireEvent.keyDown(screen.getByLabelText(t.successor), { key: 'Enter' })).toBe(false)
    expect(onCreate).not.toHaveBeenCalled()
  })

  it('WHEN the successor search finds nothing or fails THEN it says so', async () => {
    renderDialog()
    type(t.successor, 'XY')
    expect(await screen.findByText(t.noResults)).toBeInTheDocument()
    searchResult([], true)
    type(t.successor, 'XYZ')
    expect(await screen.findByText(t.searchFailed)).toBeInTheDocument()
  })

  it('WHEN a create refused for a taken EAN is edited again THEN the field names the article with a link', async () => {
    renderDialog({
      payload: { sku: 'NEW-1', name: 'Ölfilter', cost_price: 4, retail_price: 9, ean: '4006381333931', oem_numbers: ['A1'] },
      errors: {},
      eanConflict: { ean: '4006381333931', sku: 'OF-1001', itemId: 'item-7' },
    })

    expect(await screen.findByRole('alert')).toHaveTextContent('EAN bereits bei OF-1001.')
    expect(screen.getByRole('link', { name: t.openItem })).toHaveAttribute('href', '/inventory/item-7/ledger?sku=OF-1001')
    expect(screen.getByLabelText(t.ean)).toHaveValue('4006381333931')
    expect(screen.getByText('A1')).toBeInTheDocument()
    type(t.ean, '40063813339')
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('WHEN another part is submitted before the refused one is edited again THEN its successor is still sent', async () => {
    searchResult([{ id: 'next-1', sku: 'OF-2000', name: 'Ölfilter neu' }])
    const view = renderDialog()
    fillRequired()
    type(t.ean, '4006381333931')
    type(t.successor, 'OF-2')
    fireEvent.click(await screen.findByRole('button', { name: /OF-2000/ }))
    submit()
    const refused = onCreate.mock.calls[0]![0]
    open()
    fillRequired()
    submit()

    view.reopen({ payload: refused, errors: {}, eanConflict: { ean: '4006381333931', sku: 'OF-1001', itemId: 'item-7' } })
    expect(await screen.findByText('OF-2000')).toBeInTheDocument()
    type(t.ean, '40063813339')
    submit()
    expect(onCreate).toHaveBeenLastCalledWith(expect.objectContaining({ ean: '40063813339', superseded_by_id: 'next-1' }))
  })

  it('WHEN the server refuses a taken EAN THEN the part number is not marked as taken', () => {
    const error = { status: 409, data: { code: 'INVENTORY_ITEM_EAN_EXISTS', ean: '1', sku: 'A', itemId: 'x' } }
    expect(describeAddItemFieldErrors(error)).toEqual({})
    expect(describeAddItemFieldErrors({ status: 409 })).toEqual({ sku: 'skuTaken' })
  })
})
