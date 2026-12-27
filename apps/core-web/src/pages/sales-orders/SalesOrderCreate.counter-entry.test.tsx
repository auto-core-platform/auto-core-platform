import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as customersApi from '@/api/customers'
import * as inventoryApi from '@/api/inventory'
import * as salesOrdersApi from '@/api/sales-orders'
import { accessForRole } from '@/access/test-access'
import { deSales } from '@/test/de-sales'
import SalesOrderCreate from './SalesOrderCreate'

vi.mock('@/api/sales-orders')
vi.mock('@/api/inventory')
vi.mock('@/api/customers')
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeRole: 'OWNER' } }) }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const asMock = (fn: unknown) => fn as ReturnType<typeof vi.fn>
const customer = { id: 'cust-1', type: 'PRIVATE', first_name: 'Ada', last_name: 'Lovelace', block_level: 'NONE' }
const part = { id: 'part-1', sku: 'OF-1025', name: 'Ölfilter', price: 10, quantity_available: 5 }

const combobox = () => screen.getByRole('combobox', { name: new RegExp(deSales.orders.create.selectCustomer) })
const addLine = () => screen.getByRole('button', { name: deSales.orders.create.addLine })
const searchField = () => screen.queryByPlaceholderText(deSales.orders.create.searchPartsBySku)
const quantity = (index = 0) => document.getElementById(`line-${index}-quantity`) as HTMLInputElement
const pressEnter = (element: Element) => fireEvent.keyDown(element, { key: 'Enter' })

async function renderPage(blockLevel = 'NONE') {
  asMock(customersApi.useCustomers).mockReturnValue({ data: { data: [{ ...customer, block_level: blockLevel }] } })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <SalesOrderCreate />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  await screen.findByRole('combobox', { name: new RegExp(deSales.orders.create.selectCustomer) })
}

async function chooseCustomer() {
  fireEvent.click(combobox())
  fireEvent.click(await screen.findByRole('option', { name: /Ada Lovelace/ }))
}

/** Customer chosen and the part picked once: the focus sits in the first quantity. */
async function pickFirstPart() {
  await renderPage()
  await chooseCustomer()
  await waitFor(() => expect(searchField()).toHaveFocus())
  pressEnter(searchField()!)
  await waitFor(() => expect(quantity()).toHaveFocus())
}

beforeEach(() => {
  vi.clearAllMocks()
  asMock(window.matchMedia).mockImplementation((media: string) => ({ matches: false, media }))
  asMock(inventoryApi.useInventory).mockReturnValue({ data: { data: [part] } })
  asMock(inventoryApi.useInventoryStockAtSite).mockReturnValue({ data: [] })
  asMock(customersApi.useCustomer).mockReturnValue({ data: undefined })
  asMock(salesOrdersApi.useWalkInSale).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
  asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({ id: 'so-1', items: [] }) })
  asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({ id: 'so-1', items: [] }) })
})

describe('new sales order without a mouse (AUT-3383)', () => {
  it('WHEN the page opens THEN the customer field has the focus', async () => {
    await renderPage()

    await waitFor(() => expect(combobox()).toHaveFocus())
  })

  it('WHEN a part is picked THEN its quantity is focused and selected, and Enter opens an empty part search', async () => {
    await pickFirstPart()

    expect([quantity().selectionStart, quantity().selectionEnd]).toEqual([0, 1])
    fireEvent.change(quantity(), { target: { value: '3' } })
    pressEnter(quantity())

    await waitFor(() => expect(searchField()).toHaveFocus())
    expect(searchField()).toHaveValue('')
    expect(quantity()).toHaveValue('3')
  })

  it('WHEN the same part is picked again THEN its quantity rises with a hint and no second line is added', async () => {
    await pickFirstPart()
    pressEnter(quantity())
    await waitFor(() => expect(searchField()).toHaveFocus())
    pressEnter(searchField()!)

    await waitFor(() => expect(quantity()).toHaveValue('2'))
    expect(quantity(1)).toBeNull()
    expect(toast.success).toHaveBeenCalledWith('Menge erhöht: Ölfilter × 2')
    await waitFor(() => expect(quantity()).toHaveFocus())
  })

  it('WHEN the price was typed over and the part is picked again THEN a second line is added', async () => {
    await pickFirstPart()
    fireEvent.change(document.getElementById('line-0-price')!, { target: { value: '8' } })
    pressEnter(quantity())
    await waitFor(() => expect(searchField()).toHaveFocus())
    pressEnter(searchField()!)

    await waitFor(() => expect(quantity(1)).toHaveFocus())
    expect(quantity()).toHaveValue('1')
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('WHEN a code is scanned into the quantity field THEN the quantity stays and the scanned part is taken', async () => {
    await pickFirstPart()
    fireEvent.change(quantity(), { target: { value: 'OF-1025' } })
    pressEnter(quantity())

    await waitFor(() => expect(quantity()).toHaveValue('2'))
    expect(quantity(1)).toBeNull()
  })

  const expectSelected = async (index: number) => {
    await waitFor(() => expect(quantity(index)).toHaveFocus())
    expect([quantity(index).selectionStart, quantity(index).selectionEnd]).toEqual([0, quantity(index).value.length])
  }
  const scanIntoQuantity = (index: number, code: string) => {
    fireEvent.change(quantity(index), { target: { value: code } })
    pressEnter(quantity(index))
  }

  it('WHEN the same code is scanned twice in a row into the quantity THEN it reaches 3 and stays focused and selected', async () => {
    await pickFirstPart()

    scanIntoQuantity(0, 'OF-1025')
    await waitFor(() => expect(quantity()).toHaveValue('2'))
    await expectSelected(0)

    scanIntoQuantity(0, 'OF-1025')
    await waitFor(() => expect(quantity()).toHaveValue('3'))
    await expectSelected(0)
    expect(quantity(1)).toBeNull()
  })

  it('WHEN an already searched part is scanned into another line THEN the focus moves to its own quantity', async () => {
    const other = { ...part, id: 'part-2', sku: 'BP-2000', name: 'Bremsbelag' }
    asMock(inventoryApi.useInventory).mockImplementation(({ search }: { search: string }) => ({
      data: { data: [search.startsWith('BP') ? other : part] },
    }))
    await pickFirstPart()
    pressEnter(quantity())
    await waitFor(() => expect(searchField()).toHaveFocus())
    fireEvent.change(searchField()!, { target: { value: 'BP-2000' } })
    pressEnter(searchField()!)
    await expectSelected(1)

    scanIntoQuantity(1, 'OF-1025')

    await waitFor(() => expect(quantity()).toHaveValue('2'))
    await expectSelected(0)
    expect(quantity(1)).toHaveValue('1')
  })

  it('WHEN Enter is pressed on a quantity of 0 THEN the focus stays and the error shows', async () => {
    await pickFirstPart()
    fireEvent.change(quantity(), { target: { value: '0' } })
    pressEnter(quantity())

    expect(searchField()).toBeNull()
    expect(quantity()).toHaveFocus()
    expect(screen.getByRole('alert')).toHaveTextContent(deSales.orders.create.errors.quantityPositive)
  })

  it('WHEN the add button is clicked while the search is open THEN it stays open', async () => {
    await renderPage()
    await chooseCustomer()
    await waitFor(() => expect(searchField()).toHaveFocus())

    fireEvent.click(addLine())

    expect(searchField()).toHaveFocus()
  })

  it('WHEN the chosen customer is fully blocked THEN no search opens', async () => {
    await renderPage('ALL')
    await chooseCustomer()

    await waitFor(() => expect(combobox()).toHaveFocus())
    expect(searchField()).toBeNull()
  })

  it('WHEN on a touch device THEN no text field takes the focus, and a scan on the button still opens the search', async () => {
    asMock(window.matchMedia).mockImplementation((media: string) => ({ matches: media === '(pointer: coarse)', media }))
    await renderPage()
    await chooseCustomer()

    await waitFor(() => expect(addLine()).toHaveFocus())
    expect(searchField()).toBeNull()

    fireEvent.keyDown(addLine(), { key: 'O' })
    await waitFor(() => expect(searchField()).toHaveFocus())
    expect(searchField()).toHaveValue('O')
    pressEnter(searchField()!)

    await waitFor(() => expect(addLine()).toHaveFocus())
    expect(quantity()).toHaveValue('1')
    expect(quantity()).not.toHaveFocus()
  })
})
