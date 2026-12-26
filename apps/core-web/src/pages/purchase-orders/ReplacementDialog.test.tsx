import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '@/api/purchase-replacements'
import type { PurchaseOrder } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import { ReplacementDialog } from './ReplacementDialog'

registerGermanUiForTests()
vi.mock('@/api/purchase-replacements')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const po = {
  id: 'po-1',
  status: 'SENT',
  items: [
    { id: 'item-a', catalog_item_id: 'a', catalog_item: { sku: 'A-1', name: 'Bremsbelag' }, quantity: 4, quantity_received: 0, quantity_replaced: 0, unit_cost: '10.00' },
    { id: 'item-x', catalog_item_id: 'x', catalog_item: { sku: 'X-9', name: 'Feder' }, quantity: 4, quantity_received: 0, quantity_replaced: 0, unit_cost: null },
  ],
} as unknown as PurchaseOrder

const article = (sku: string) => ({ catalogItemId: `id-${sku}`, sku, name: `Teil ${sku}`, retailPrice: '95.00' })

let successor: ReturnType<typeof article> | null
let customer: api.ReplacementPreview['customer']
const mutate = vi.fn()

beforeEach(() => {
  successor = null
  customer = null
  mutate.mockReset()
  vi.mocked(api.useReplacePart).mockReturnValue({ mutate, isPending: false } as unknown as ReturnType<typeof api.useReplacePart>)
  vi.mocked(api.useReplacementPreviews).mockImplementation(
    (_orderId, _itemId, numbers) =>
      numbers.map((number) => ({
        data: { openQuantity: 4, replacedQuantity: 0, successor, match: number === 'B-2' ? article('B-2') : null, customer },
        isError: false,
      })) as unknown as ReturnType<typeof api.useReplacementPreviews>,
  )
})

afterEach(cleanup)

const open = () => render(<ReplacementDialog po={po} itemId="item-a" onClose={vi.fn()} />)
const type = (label: RegExp | string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
const submit = () => screen.getByRole('button', { name: 'Ersatz speichern' })
const request = () => mutate.mock.calls.at(-1)?.[0].request

/** The typed number counts once the debounced preview for it is there. */
async function enterReplacement(number: string) {
  type(/Neue Teilenummer/, number)
  fireEvent.click(screen.getByRole('button', { name: 'Ja, Ersatz' }))
  await screen.findByLabelText(/Stück je altem Teil/)
}

describe('ReplacementDialog', () => {
  it('proposes the known successor and takes it with one click', () => {
    successor = article('B-2')
    open()
    fireEvent.click(screen.getByRole('button', { name: 'B-2 übernehmen' }))
    expect(request()).toEqual({
      source: 'SUPPLIER_CONFIRMATION',
      oldLines: [{ itemId: 'item-a', quantity: 4, expectedReplaced: 0 }],
      newParts: [{ catalogItemId: 'id-B-2', quantity: 4, unitCost: 10 }],
    })
  })

  it('shows why nothing can be saved while the number is empty', () => {
    open()
    expect(submit()).toBeDisabled()
    expect(screen.getByText('Neue Teilenummer fehlt')).toBeInTheDocument()
  })

  it('asks "Ersatz oder falsch geliefert?" and books nothing for a wrong delivery', () => {
    open()
    type(/Neue Teilenummer/, 'Q-7')
    expect(screen.getByText('Ersatz für A-1?')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Falsch geliefert' }))
    expect(screen.getByTestId('replacement-wrong-hint')).toHaveTextContent('Die Position bleibt offen')
    expect(screen.queryByRole('button', { name: 'Ersatz speichern' })).not.toBeInTheDocument()
  })

  it('saves a known part with the quantity per old part', async () => {
    open()
    await enterReplacement('B-2')
    type(/Menge A-1/, '2')
    type(/Stück je altem Teil/, '2')
    await screen.findByTestId('replacement-match')
    await vi.waitFor(() => expect(submit()).toBeEnabled())
    fireEvent.click(submit())
    expect(request().oldLines).toEqual([{ itemId: 'item-a', quantity: 2, expectedReplaced: 0 }])
    expect(request().newParts).toEqual([{ catalogItemId: 'id-B-2', quantity: 4, unitCost: 10 }])
    expect(request().remember).toBe(false)
  })

  it('asks for a sales price of an unknown part without list price', async () => {
    open()
    await enterReplacement('NEU-1')
    await screen.findByText('VK- oder Listenpreis fehlt')
    expect(submit()).toBeDisabled()
    type(/VK-Preis/, '49,90')
    await vi.waitFor(() => expect(submit()).toBeEnabled())
    fireEvent.click(submit())
    expect(request().newParts).toEqual([{ sku: 'NEU-1', quantity: 4, unitCost: 10, salesPrice: 49.9 }])
  })

  it('combines a further old line into the same new part', async () => {
    open()
    await enterReplacement('B-2')
    fireEvent.click(screen.getByRole('checkbox', { name: 'X-9 Feder' }))
    expect(screen.queryByRole('checkbox', { name: 'Gilt das immer?' })).not.toBeInTheDocument()
    await vi.waitFor(() => expect(submit()).toBeEnabled())
    fireEvent.click(submit())
    expect(request().oldLines.map((line: { itemId: string }) => line.itemId)).toEqual(['item-a', 'item-x'])
  })

  it('offers both prices when the server asks and resends the choice', async () => {
    mutate.mockImplementationOnce((_input, options) =>
      options.onError({
        status: 409,
        data: { code: 'PURCHASE_REPLACEMENT_PRICE_CHOICE_REQUIRED', params: { oldPrice: '80.00', newPrice: '95.00' } },
      }),
    )
    open()
    await enterReplacement('B-2')
    await vi.waitFor(() => expect(submit()).toBeEnabled())
    fireEvent.click(submit())
    expect(screen.getByRole('button', { name: /80,00.*behalten/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /95,00.*nehmen/ }))
    expect(request().priceDecision).toBe('NEW')
  })

  it('offers the complaint for billed, missing goods and repeats the save with it (AUT-4594)', async () => {
    mutate.mockImplementationOnce((_input, options) =>
      options.onError({
        status: 409,
        data: { code: 'PURCHASE_ORDER_BILLED_NOT_RECEIVED', params: { quantity: '4' } },
      }),
    )
    open()
    await enterReplacement('B-2')
    await vi.waitFor(() => expect(submit()).toBeEnabled())
    fireEvent.click(submit())
    expect(request().complaintForBilledGoods).toBeUndefined()

    fireEvent.click(screen.getByRole('button', { name: 'Reklamation eröffnen' }))

    expect(mutate).toHaveBeenCalledTimes(2)
    expect(request().complaintForBilledGoods).toBe(true)
  })

  it('says that an approved customer price stays', async () => {
    customer = { kind: 'workshop', documentNumber: 'WO-7', unitPrice: '80.00', approved: true }
    open()
    await enterReplacement('B-2')
    expect(screen.getByTestId('replacement-approved-price')).toHaveTextContent(/80,00.*bleibt \(WO-7\)/)
  })
})
