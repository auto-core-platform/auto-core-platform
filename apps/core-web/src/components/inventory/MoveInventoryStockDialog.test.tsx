import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import deInventory from '../../../../../locales/de/inventory.json'
import { MoveInventoryStockDialog, isMoveFormValid, presetTargetBin } from './MoveInventoryStockDialog'

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))

const move = deInventory.moveStock
const item = { id: 'item-1', sku: 'BRK-001', name: 'Brake Pad' }

function jsonResponse(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) } as Response
}

function renderDialog(onDone = vi.fn(), dialogItem: Parameters<typeof MoveInventoryStockDialog>[0]['item'] = item, initialFromId?: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MoveInventoryStockDialog item={dialogItem} open={true} onOpenChange={vi.fn()} onDone={onDone} initialFromId={initialFromId} />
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

beforeEach(() => {
  postBodies = []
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

describe('presetTargetBin', () => {
  const bins = [{ id: 'bin-a' }, { id: 'bin-b' }]
  it.each([
    ['bin-b', 'bin-a', 'bin-b'],
    ['bin-a', 'bin-a', ''],
    ['gone', 'bin-a', ''],
    [null, 'bin-a', ''],
    [undefined, '', ''],
  ])('default %s from %s gives %s', (defaultId, fromId, expected) => {
    expect(presetTargetBin(defaultId, fromId, bins)).toBe(expected)
  })
})

describe('MoveInventoryStockDialog', () => {
  it('WHEN the article has a default bin THEN "Nach" is prefilled and marked, and the move posts it', async () => {
    const onDone = renderDialog(vi.fn(), { ...item, default_location_id: 'bin-b' }, 'bin-a')

    await waitFor(() => expect(screen.getByRole('combobox', { name: move.to })).toHaveTextContent('Fach B'))
    expect(screen.getByText(move.defaultBin)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(move.quantity), { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: move.submit }))

    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(postBodies).toEqual([{ fromLocationId: 'bin-a', toLocationId: 'bin-b', quantity: 2, setAsDefault: false }])
  })

  it('WHEN the default bin is the source bin THEN "Nach" stays empty', async () => {
    renderDialog(vi.fn(), { ...item, default_location_id: 'bin-a' }, 'bin-a')
    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())

    expect(await screen.findByRole('combobox', { name: move.to })).toHaveTextContent(move.selectBin)
    expect(screen.queryByText(move.defaultBin)).not.toBeInTheDocument()
  })

  it('WHEN the article has no default bin THEN "Nach" stays empty', async () => {
    renderDialog()

    expect(await screen.findByRole('combobox', { name: move.to })).toHaveTextContent(move.selectBin)
    expect(screen.queryByText(move.defaultBin)).not.toBeInTheDocument()
  })

  it('WHEN two bins and a quantity are chosen THEN it posts the move with the default flag and reports done', async () => {
    const onDone = renderDialog()

    await pick(move.from, 'Fach A')
    await pick(move.to, 'Fach B')
    fireEvent.change(screen.getByLabelText(move.quantity), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('checkbox', { name: move.setDefault }))
    fireEvent.click(screen.getByRole('button', { name: move.submit }))

    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(postBodies).toEqual([{ fromLocationId: 'bin-a', toLocationId: 'bin-b', quantity: 3, setAsDefault: true }])
  })

  it('offers only bins, never warehouses', async () => {
    renderDialog()
    fireEvent.click(screen.getByRole('combobox', { name: move.from }))

    expect(await screen.findByRole('option', { name: 'Fach A' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Lager 1' })).not.toBeInTheDocument()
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

    await pick(move.from, 'Fach A')
    await pick(move.to, 'Fach B')
    fireEvent.change(screen.getByLabelText(move.quantity), { target: { value: '99' } })
    fireEvent.click(screen.getByRole('button', { name: move.submit }))

    expect(await screen.findByRole('alert')).not.toHaveTextContent('')
    expect(onDone).not.toHaveBeenCalled()
  })
})
