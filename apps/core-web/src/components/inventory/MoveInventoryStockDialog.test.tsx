import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import deInventory from '../../../../../locales/de/inventory.json'
import { MoveInventoryStockDialog, isMoveFormValid } from './MoveInventoryStockDialog'

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))

const move = deInventory.moveStock
const item = { id: 'item-1', sku: 'BRK-001', name: 'Brake Pad' }

function jsonResponse(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) } as Response
}

function renderDialog(onDone = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MoveInventoryStockDialog item={item} open={true} onOpenChange={vi.fn()} onDone={onDone} />
    </QueryClientProvider>,
  )
  return onDone
}

async function pick(label: string, option: string) {
  fireEvent.click(screen.getByRole('combobox', { name: label }))
  fireEvent.click(await screen.findByRole('option', { name: option }))
}

let postBodies: unknown[]
let moveResponse: () => Response
let stockRows: unknown[]

const row = (id: string, name: string, onHand: number, reserved = 0) => ({
  location_id: id,
  location_code: id,
  location_name: name,
  quantity_on_hand: onHand,
  quantity_reserved: reserved,
  last_movement_at: null,
})

beforeEach(() => {
  postBodies = []
  stockRows = [row('bin-a', 'Fach A', 8), row('bin-b', 'Fach B', 5, 2), row('bin-c', 'Fach C', 0)]
  moveResponse = () => jsonResponse({ movementGroupId: 'group-1' }, 201)
  vi.mocked(fetchWithAuth).mockImplementation((input, init) => {
    const url = String(input)
    if (url.includes('/locations')) {
      return Promise.resolve(
        jsonResponse([
          { id: 'bin-a', name: 'Fach A', code: 'A', type: 'bin' },
          { id: 'bin-b', name: 'Fach B', code: 'B', type: 'bin' },
          { id: 'wh-1', name: 'Lager 1', code: 'W', type: 'warehouse' },
        ]),
      )
    }
    if (url.includes('/stock-by-location')) return Promise.resolve(jsonResponse(stockRows))
    if (init?.method === 'POST' && url.endsWith('/move')) {
      postBodies.push(JSON.parse(String(init.body)))
      return Promise.resolve(moveResponse())
    }
    return Promise.resolve(jsonResponse({}))
  })
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('isMoveFormValid', () => {
  it.each([
    ['a', 'b', 2, true],
    ['a', 'a', 2, false],
    ['', 'b', 2, false],
    ['a', 'b', 0, false],
    ['a', 'b', Number.NaN, false],
  ])('from %s to %s quantity %s is %s', (from, to, quantity, expected) => {
    expect(isMoveFormValid(from, to, quantity)).toBe(expected)
  })
})

describe('MoveInventoryStockDialog', () => {
  it('WHEN two bins and a quantity are chosen THEN it posts the move with the default flag and reports done', async () => {
    const onDone = renderDialog()

    await pick(move.from, 'Fach A – 8 frei')
    await pick(move.to, 'Fach B')
    fireEvent.change(screen.getByLabelText(move.quantity), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('checkbox', { name: move.setDefault }))
    fireEvent.click(screen.getByRole('button', { name: move.submit }))

    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(postBodies).toEqual([{ fromLocationId: 'bin-a', toLocationId: 'bin-b', quantity: 3, setAsDefault: true }])
  })

  it('WHEN the source list opens THEN only bins holding this part are offered, each with its free quantity', async () => {
    renderDialog()
    fireEvent.click(screen.getByRole('combobox', { name: move.from }))

    expect(await screen.findByRole('option', { name: 'Fach A – 8 frei' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Fach B – 3 frei, 2 reserviert' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Fach C/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Lager 1/ })).not.toBeInTheDocument()
  })

  it('WHEN only one bin holds stock THEN it is preselected as source', async () => {
    stockRows = [row('bin-a', 'Fach A', 4)]
    renderDialog()

    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: move.from })).toHaveTextContent('Fach A – 4 frei'),
    )
  })

  it('EMPTY: WHEN no bin holds stock THEN the dialog says so', async () => {
    stockRows = []
    renderDialog()

    expect(await screen.findByText(move.noSource)).toBeInTheDocument()
  })

  it('WHEN the quantity exceeds the free stock THEN the field reports it before submit and nothing is posted', async () => {
    renderDialog()
    await pick(move.from, 'Fach A – 8 frei')
    await pick(move.to, 'Fach B')
    fireEvent.change(screen.getByLabelText(move.quantity), { target: { value: '9' } })

    expect(await screen.findByText('Nur 8 frei an diesem Platz.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: move.submit })).toBeDisabled()
    expect(postBodies).toHaveLength(0)
  })

  it('WHEN "Alles" is pressed THEN the quantity is set to the free stock', async () => {
    renderDialog()
    await pick(move.from, 'Fach A – 8 frei')
    fireEvent.click(await screen.findByRole('button', { name: move.all }))

    expect(screen.getByLabelText(move.quantity)).toHaveValue('8')
  })

  it('EMPTY: WHEN nothing is filled in THEN it shows the validation message and posts nothing', async () => {
    renderDialog()

    fireEvent.click(screen.getByRole('button', { name: move.submit }))

    expect(await screen.findByRole('alert')).toHaveTextContent(move.validation)
    expect(postBodies).toHaveLength(0)
  })

  it('ERROR: WHEN the server refuses the quantity THEN the message stays in the dialog and nothing is reported done', async () => {
    moveResponse = () =>
      jsonResponse({ statusCode: 422, code: 'STOCK_MOVE_INSUFFICIENT_AVAILABLE', message: 'too much' }, 422)
    const onDone = renderDialog()

    await pick(move.from, 'Fach A – 8 frei')
    await pick(move.to, 'Fach B')
    fireEvent.change(screen.getByLabelText(move.quantity), { target: { value: '99' } })
    fireEvent.click(screen.getByRole('button', { name: move.submit }))

    expect(await screen.findByRole('alert')).not.toHaveTextContent('')
    expect(onDone).not.toHaveBeenCalled()
  })
})
