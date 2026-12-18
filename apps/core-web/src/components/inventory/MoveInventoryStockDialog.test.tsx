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

    await pick(move.from, 'A — Fach A – 8 frei')
    await pick(move.to, 'B — Fach B')
    fireEvent.change(screen.getByLabelText(move.quantity), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('checkbox', { name: move.setDefault }))
    fireEvent.click(screen.getByRole('button', { name: move.submit }))

    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(postBodies).toEqual([{ fromLocationId: 'bin-a', toLocationId: 'bin-b', quantity: 3, setAsDefault: true }])
  })

  it('WHEN only one bin holds stock THEN it is preselected as source', async () => {
    stockRows = [row('bin-a', 'Fach A', 4)]
    renderDialog()

    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: move.from })).toHaveTextContent('A — Fach A – 4 frei'),
    )
  })

  it('EMPTY: WHEN no bin holds stock THEN the dialog says so', async () => {
    stockRows = []
    renderDialog()

    expect(await screen.findByText(move.noSource)).toBeInTheDocument()
  })

  it.each([['', deInventory.quantityField.required], ['0', deInventory.quantityField.notPositive], ['-3', deInventory.quantityField.notPositive]])(
    'EMPTY: WHEN the quantity is %j THEN the button is disabled with the reason under it and nothing is posted',
    async (typed, reason) => {
      renderDialog()
      if (typed) fireEvent.change(screen.getByLabelText(move.quantity), { target: { value: typed } })

      const button = screen.getByRole('button', { name: move.submit })
      expect(button).toBeDisabled()
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(reason)
      expect(button).toHaveAccessibleDescription(reason)
      fireEvent.click(button)
      expect(postBodies).toHaveLength(0)
    },
  )

  it('ERROR: WHEN the server refuses the quantity THEN the message stays in the dialog and nothing is reported done', async () => {
    moveResponse = () =>
      jsonResponse({ statusCode: 422, code: 'STOCK_MOVE_INSUFFICIENT_AVAILABLE', message: 'too much' }, 422)
    const onDone = renderDialog()

    await pick(move.from, 'A — Fach A – 8 frei')
    await pick(move.to, 'B — Fach B')
    fireEvent.change(screen.getByLabelText(move.quantity), { target: { value: '99' } })
    fireEvent.click(screen.getByRole('button', { name: move.submit }))

    expect(await screen.findByRole('alert')).not.toHaveTextContent('')
    expect(onDone).not.toHaveBeenCalled()
  })

  it('ERROR: WHEN a piece item gets a fractional quantity THEN the localized whole-number hint shows in the dialog', async () => {
    moveResponse = () =>
      jsonResponse({ statusCode: 400, code: 'STOCK_QUANTITY_NOT_WHOLE', message: 'This item is counted in pieces' }, 400)
    const onDone = renderDialog()

    await pick(move.from, 'A — Fach A – 8 frei')
    await pick(move.to, 'B — Fach B')
    fireEvent.change(screen.getByLabelText(move.quantity), { target: { value: '0,5' } })
    fireEvent.click(screen.getByRole('button', { name: move.submit }))

    const hint = await screen.findByText('Nur ganze Stückzahlen möglich.')
    const field = screen.getByLabelText(move.quantity)
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field.getAttribute('aria-describedby')).toBe(hint.id)
    expect(onDone).not.toHaveBeenCalled()

    fireEvent.change(field, { target: { value: '1' } })
    expect(screen.queryByText('Nur ganze Stückzahlen möglich.')).not.toBeInTheDocument()
  })

  it('WHEN an incomplete form is submitted THEN the validation message shows, and it goes away when the quantity exceeds the free stock so only the excess message stands', async () => {
    renderDialog()

    await pick(move.from, 'A — Fach A – 8 frei')
    const field = screen.getByLabelText(move.quantity)
    fireEvent.change(field, { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: move.submit }))
    expect(await screen.findByText(move.validation)).toBeInTheDocument()
    expect(postBodies).toHaveLength(0)

    fireEvent.change(field, { target: { value: '99' } })
    expect(screen.queryByText(move.validation)).not.toBeInTheDocument()
    expect(screen.getAllByRole('alert').filter((node) => node.textContent)).toHaveLength(1)
  })

  it.each([
    ['Von', move.from, 'A — Fach A – 8 frei'],
    ['Nach', move.to, 'B — Fach B'],
  ])('WHEN %s changes after a failed submit THEN the stale validation message is cleared', async (_name, label, option) => {
    renderDialog()

    fireEvent.change(screen.getByLabelText(move.quantity), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: move.submit }))
    expect(await screen.findByText(move.validation)).toBeInTheDocument()

    await pick(label, option)
    expect(screen.queryByText(move.validation)).not.toBeInTheDocument()
  })
})
