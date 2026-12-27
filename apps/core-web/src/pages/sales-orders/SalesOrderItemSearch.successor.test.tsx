import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as inventoryApi from '@/api/inventory'
import type { InventoryItem } from '@/api/types'
import { deSales } from '@/test/de-sales'
import { SalesOrderItemSearch } from './SalesOrderItemSearch'

vi.mock('@/api/inventory', () => ({ useInventory: vi.fn(), useSalesOrderParts: vi.fn() }))

const part = (id: string, sku: string, available: number, price: number, extra: Partial<InventoryItem> = {}) =>
  ({ id, sku, name: `Ölfilter ${sku}`, price, quantity_available: available, ...extra }) as InventoryItem
const NEW = part('p-new', '06J-115-561-B', 25, 18)
const old = (available: number) => part('p-old', '06J-115-403-C', available, 15, { successor_item: NEW })

let hits: InventoryItem[] | undefined
const onPick = vi.fn()

function open() {
  vi.mocked(inventoryApi.useInventory).mockImplementation(
    () => ({ data: hits && { data: hits }, isError: false }) as unknown as ReturnType<typeof inventoryApi.useInventory>,
  )
  const element = () => <SalesOrderItemSearch onPick={onPick} onPickFree={vi.fn()} onPickLabor={vi.fn()} />
  const view = render(element())
  fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
  return { rerender: () => view.rerender(element()) }
}

const input = () => screen.getByPlaceholderText(deSales.orders.create.searchPartsBySku)
const press = (key: string) => fireEvent.keyDown(input(), { key })
const options = () => screen.getAllByRole('option')

describe('SalesOrderItemSearch superseded parts (AUT-3369)', () => {
  beforeEach(() => {
    hits = [old(0)]
    onPick.mockReset()
  })

  it('WHEN a superseded part is found THEN its row names the successor with stock and price, and picking it adds the successor', () => {
    open()
    const [row] = options()
    expect(row).toHaveTextContent('06J-115-403-C')
    expect(row).toHaveTextContent('Ersetzt durch 06J-115-561-B,')
    expect(row).toHaveTextContent('25 verfügbar')
    expect(row).toHaveTextContent('18,00')
    fireEvent.click(row)
    expect(onPick).toHaveBeenCalledWith(NEW)
  })

  it('WHEN the old part has no stock THEN there is no row to take the old one', () => {
    open()
    expect(screen.queryByText('Altes Teil 06J-115-403-C nehmen')).not.toBeInTheDocument()
  })

  it('WHEN the old part has stock left THEN a second row takes the old part, also by arrow key', () => {
    hits = [old(2)]
    open()
    const [, oldRow] = options()
    expect(oldRow).toHaveTextContent('Altes Teil 06J-115-403-C nehmen')
    expect(oldRow).toHaveTextContent('2 verfügbar')
    expect(oldRow).toHaveTextContent('15,00')
    press('ArrowDown')
    press('Enter')
    expect(onPick).toHaveBeenCalledWith(hits![0])
  })

  it('WHEN Enter follows a scanned old number at once THEN the successor is added', () => {
    hits = undefined
    const view = open()
    fireEvent.change(input(), { target: { value: '06J-115-403-C' } })
    press('Enter')
    hits = [old(2)]
    view.rerender()
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(onPick).toHaveBeenCalledWith(NEW)
  })
})
