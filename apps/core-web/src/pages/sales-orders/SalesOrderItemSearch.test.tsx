import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as inventoryApi from '@/api/inventory'
import { deSales } from '@/test/de-sales'
import { SalesOrderItemSearch } from './SalesOrderItemSearch'

vi.mock('@/api/inventory', () => ({ useInventory: vi.fn(), useSalesOrderParts: vi.fn() }))

const part = (id: string, sku: string) => ({ id, sku, name: `Teil ${sku}`, price: 10, quantity_available: 3 })
const LONGER = part('p-long', 'OF-1025-VAL')
const EXACT = part('p-exact', 'OF-1025')

/** `undefined` hits = the search is still running. */
let hits: Array<ReturnType<typeof part>> | undefined
let isError = false
const onPick = vi.fn()
const onPickFree = vi.fn()
const onPickLabor = vi.fn()

function open() {
  vi.mocked(inventoryApi.useInventory).mockImplementation(
    () => ({ data: hits && { data: hits }, isError }) as unknown as ReturnType<typeof inventoryApi.useInventory>,
  )
  const element = () => <SalesOrderItemSearch onPick={onPick} onPickFree={onPickFree} onPickLabor={onPickLabor} />
  const view = render(element())
  fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
  return { rerender: () => view.rerender(element()) }
}

const input = () => screen.getByPlaceholderText(deSales.orders.create.searchPartsBySku)
const type = (value: string) => fireEvent.change(input(), { target: { value } })
const press = (key: string) => fireEvent.keyDown(input(), { key })
const marked = () => screen.queryAllByRole('option', { selected: true }).map((option) => option.textContent)

describe('SalesOrderItemSearch keyboard (AUT-3352)', () => {
  beforeEach(() => {
    hits = [LONGER]
    isError = false
    onPick.mockReset()
    onPickFree.mockReset()
    onPickLabor.mockReset()
  })

  it('WHEN hits are listed THEN the first is marked and Enter takes it', () => {
    open()
    type('OF-10')
    expect(marked()).toEqual([expect.stringContaining('OF-1025-VAL')])
    press('Enter')
    expect(onPick).toHaveBeenCalledWith(LONGER)
    expect(onPickFree).not.toHaveBeenCalled()
  })

  it('WHEN a listed part has exactly the typed number THEN Enter takes that one', () => {
    hits = [LONGER, EXACT]
    open()
    type('of-1025')
    press('Enter')
    expect(onPick).toHaveBeenCalledWith(EXACT)
  })

  it('WHEN Enter is pressed while the search runs THEN no free line, and the hit is taken once it arrives', () => {
    hits = undefined
    const view = open()
    type('OF-1025-VAL')
    expect(screen.getByRole('status')).toHaveTextContent(deSales.orders.create.searchingParts)
    expect(screen.queryByRole('option')).not.toBeInTheDocument()
    press('Enter')
    expect(onPickFree).not.toHaveBeenCalled()
    expect(onPick).not.toHaveBeenCalled()
    hits = [LONGER]
    view.rerender()
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(onPick).toHaveBeenCalledWith(LONGER)
    expect(onPickFree).not.toHaveBeenCalled()
  })

  it('WHEN the text changes after an early Enter THEN nothing is taken automatically', () => {
    hits = undefined
    const view = open()
    type('OF-1025')
    press('Enter')
    type('OF-10259')
    hits = [LONGER]
    view.rerender()
    expect(onPick).not.toHaveBeenCalled()
  })

  it('WHEN the search finds nothing THEN the free line is visibly marked and only a further Enter takes it', () => {
    hits = undefined
    const view = open()
    type('Pfand')
    press('Enter')
    hits = []
    view.rerender()
    expect(onPickFree).not.toHaveBeenCalled()
    expect(screen.getByRole('status')).toHaveTextContent(deSales.orders.create.noParts)
    expect(marked()).toEqual(['Freie Position „Pfand“ hinzufügen'])
    press('Enter')
    expect(onPickFree).toHaveBeenCalledWith('Pfand')
  })

  it('WHEN the free line is chosen with the arrow key THEN Enter takes it, and pointing at it does not mark it', () => {
    open()
    type('Pfand')
    fireEvent.pointerMove(screen.getByRole('option', { name: /Freie Position/ }))
    expect(marked()).toEqual([expect.stringContaining('OF-1025-VAL')])
    press('ArrowDown')
    press('Enter')
    expect(onPickFree).toHaveBeenCalledWith('Pfand')
    expect(onPick).not.toHaveBeenCalled()
  })

  it('WHEN the search fails THEN it says so, Enter adds nothing and only the arrow key reaches the free line', () => {
    hits = undefined
    isError = true
    open()
    type('Pfand')
    expect(screen.getByRole('status')).toHaveTextContent(deSales.orders.create.partSearchFailed)
    press('Enter')
    expect(onPickFree).not.toHaveBeenCalled()
    expect(onPick).not.toHaveBeenCalled()
    press('ArrowDown')
    press('Enter')
    expect(onPickFree).toHaveBeenCalledWith('Pfand')
  })

  it('WHEN an early Enter meets several hits without the typed number THEN nothing is taken until a second Enter', () => {
    hits = undefined
    const view = open()
    type('1025')
    press('Enter')
    hits = [LONGER, EXACT]
    view.rerender()
    expect(onPick).not.toHaveBeenCalled()
    expect(onPickFree).not.toHaveBeenCalled()
    expect(marked()).toEqual([expect.stringContaining('OF-1025-VAL')])
    press('Enter')
    expect(onPick).toHaveBeenCalledWith(LONGER)
  })

  it('WHEN the number is scanned without separators THEN an early Enter takes exactly that part', () => {
    hits = undefined
    const view = open()
    type('of1025')
    press('Enter')
    hits = [LONGER, EXACT]
    view.rerender()
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(onPick).toHaveBeenCalledWith(EXACT)
  })

  it('WHEN Enter is pressed on an empty field while loading THEN no part is taken', () => {
    hits = undefined
    const view = open()
    press('Enter')
    hits = [LONGER]
    view.rerender()
    expect(onPick).not.toHaveBeenCalled()
  })

  it('WHEN the free line was chosen by arrow key and the search is reopened THEN the hit is marked again', () => {
    open()
    type('OF-1025-VAL')
    press('ArrowDown')
    press('Escape')
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
    expect(marked()).toEqual([expect.stringContaining('OF-1025-VAL')])
  })
})
