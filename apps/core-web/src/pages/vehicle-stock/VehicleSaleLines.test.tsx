import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { VehicleSale, VehicleSaleLine } from '@/api/vehicle-stock'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { registerGermanUiForTests } from '@/test/german-ui'
import { confirmedVehicleSale } from './vehicle-sale-confirm'
import { saleRevenueTotal, saleTotal, storedCarPrice } from './vehicle-sale-lines'
import { VehicleSaleLines } from './VehicleSaleLines'
import deVehicleStock from '../../../../../locales/de/vehicleStock.json'

const { changeLine, createOrder, articles, role } = vi.hoisted(() => ({
  changeLine: vi.fn(),
  createOrder: vi.fn(),
  articles: { data: undefined as unknown[] | undefined, isError: false, error: null as Error | null },
  role: { value: 'SALES' as 'SALES' | 'ACCOUNTING' },
}))

vi.mock('@/api/vehicle-stock', () => ({
  useChangeVehicleSaleLine: () => ({ mutateAsync: changeLine }),
  useCreateVehicleSaleInternalOrder: () => ({ mutateAsync: createOrder }),
  useVehicleSaleAccessories: (_saleId: string, search: string) => (search ? articles : { data: undefined }),
}))
vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => accessForRole(role.value) }))
// The NoVA button (VehicleSaleNova.test.tsx) stays out: no capability here.
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ isPending: false }), selectEffectiveCapabilities: () => null }))
vi.mock('@/api/vehicle-sale-nova', () => ({
  useSaveVehicleSaleNova: () => ({ mutateAsync: vi.fn() }),
  useConfirmVehicleSaleNova: () => ({ mutateAsync: vi.fn() }),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

registerGermanUiForTests()

const copy = deVehicleStock.sale.lines

const line = (id: string, line_type: VehicleSaleLine['line_type'], total: number, extra: Partial<VehicleSaleLine> = {}): VehicleSaleLine => ({
  id,
  line_type,
  position: 0,
  description: id,
  quantity: '1',
  unit_price_gross: String(total),
  total_gross: String(total),
  discount_target_line_id: null,
  ...extra,
})

const car = line('car', 'VEHICLE', 30000, { description: '' })
const sale = (lines: VehicleSaleLine[], price: number) =>
  ({ id: 'sale-1', sale_price: String(price), total_gross: String(price), lines }) as unknown as VehicleSale
const carOnly = sale([car], 30000)
const withExtras = sale(
  [car, line('Winterräder', 'ACCESSORY', 595), line('Nachlass', 'DISCOUNT', 500, { discount_target_line_id: 'car' })],
  30095,
)

const beforeChange = vi.fn(async () => undefined)

function show(props: Partial<Parameters<typeof VehicleSaleLines>[0]> = {}) {
  return render(<VehicleSaleLines sale={carOnly} saleId="sale-1" locked={false} standard beforeChange={beforeChange} {...props} />)
}

const addButton = () => screen.getByRole('button', { name: copy.add })

beforeEach(() => {
  role.value = 'SALES'
  changeLine.mockReset().mockResolvedValue({})
  createOrder.mockReset().mockResolvedValue({ open_internal_order: { id: 'wo-1', order_number: 'WO-1' } })
  Object.assign(articles, { data: undefined, isError: false, error: null })
  beforeChange.mockClear()
})
afterEach(cleanup)

describe('VehicleSaleLines (AUT-4545)', () => {
  it('shows only the add button for a sale with only the car', () => {
    show()
    expect(addButton()).toBeEnabled()
    expect(screen.queryByRole('list')).toBeNull()
    expect(screen.queryByTestId('sale-lines-total')).toBeNull()
  })

  it('saves the sale first and then adds the position as typed', async () => {
    show()
    fireEvent.click(addButton())
    const dialog = screen.getByRole('dialog')
    const save = within(dialog).getByRole('button', { name: copy.save })
    expect(save).toBeDisabled()
    expect(within(dialog).getByTestId('disabled-reason').textContent).toBe(copy.incomplete)

    fireEvent.change(within(dialog).getByLabelText(copy.name), { target: { value: ' Winterräder ' } })
    fireEvent.change(within(dialog).getByLabelText(copy.quantity), { target: { value: '2' } })
    fireEvent.change(within(dialog).getByLabelText(copy.price), { target: { value: '297,50' } })
    await act(async () => fireEvent.click(save))

    expect(beforeChange).toHaveBeenCalled()
    expect(changeLine).toHaveBeenCalledWith({
      type: 'add',
      data: { line_type: 'ACCESSORY', description: 'Winterräder', quantity: 2, unit_price_gross: 297.5 },
    })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('adds a discount on a sale stored before positions existed, whose car has no id', async () => {
    // The Radix select needs these, which jsdom lacks.
    Element.prototype.scrollIntoView = vi.fn()
    Element.prototype.hasPointerCapture = vi.fn(() => false)
    show({ sale: sale([{ ...car, id: null }], 30000) })
    fireEvent.click(addButton())
    const dialog = screen.getByRole('dialog', { name: copy.addTitle })
    fireEvent.keyDown(within(dialog).getByRole('combobox', { name: copy.type }), { key: 'ArrowDown' })
    fireEvent.click(screen.getByRole('option', { name: copy.types.DISCOUNT }))
    expect(within(dialog).getByRole('combobox', { name: copy.target }).textContent).toContain(copy.types.VEHICLE)
    fireEvent.change(within(dialog).getByLabelText(copy.name), { target: { value: 'Nachlass' } })
    fireEvent.change(within(dialog).getByLabelText(copy.discountAmount), { target: { value: '340' } })
    await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: copy.save })))

    // Without a target the server takes the car.
    expect(changeLine).toHaveBeenCalledWith({
      type: 'add',
      data: { line_type: 'DISCOUNT', description: 'Nachlass', quantity: 1, unit_price_gross: 340 },
    })
  })

  it('says before removing a position that its discount goes too', async () => {
    const hitch = line('Kupplung', 'ACCESSORY', 595)
    const off = line('Aktion', 'DISCOUNT', 50, { discount_target_line_id: 'Kupplung' })
    render(
      <>
        <VehicleSaleLines sale={sale([car, hitch, off], 30545)} saleId="sale-1" locked={false} standard beforeChange={beforeChange} />
        <EntityActionConfirmHost />
      </>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Kupplung entfernen' }))
    const confirm = screen.getByRole('alertdialog')
    expect(confirm.textContent).toContain(copy.removeWithDiscount)
    expect(changeLine).not.toHaveBeenCalled()

    await act(async () => fireEvent.click(within(confirm).getByRole('button', { name: copy.remove })))
    expect(changeLine).toHaveBeenCalledWith({ type: 'remove', lineId: 'Kupplung' })
  })

  it('keeps the dialog open when the server refuses', async () => {
    changeLine.mockRejectedValue(new Error('refused'))
    show()
    fireEvent.click(addButton())
    fireEvent.change(screen.getByLabelText(copy.name), { target: { value: 'Zu viel' } })
    fireEvent.change(screen.getByLabelText(copy.price), { target: { value: '1' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: copy.save })))
    expect(changeLine).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText<HTMLInputElement>(copy.name).value).toBe('Zu viel')
  })

  it('lists positions with the discount as a minus, the total and the contract note, and removes one', async () => {
    show({ sale: withExtras })
    const rows = screen.getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(rows[1].textContent).toContain('-')
    expect(screen.getByTestId('sale-lines-total').textContent).toContain('30.095')
    expect(screen.getByText(copy.notInContract)).toBeTruthy()

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Winterräder entfernen' })))
    expect(changeLine).toHaveBeenCalledWith({ type: 'remove', lineId: 'Winterräder' })
  })

  it('changes a position with its stored values prefilled', async () => {
    show({ sale: withExtras })
    fireEvent.click(screen.getByRole('button', { name: 'Winterräder ändern' }))
    fireEvent.change(screen.getByLabelText(copy.price), { target: { value: '600' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: copy.save })))
    expect(changeLine).toHaveBeenCalledWith({
      type: 'update',
      lineId: 'Winterräder',
      data: { description: 'Winterräder', quantity: 1, unit_price_gross: 600 },
    })
  })

  it('only removes on a margin sale', () => {
    show({ sale: withExtras, standard: false })
    expect(screen.queryByRole('button', { name: copy.add })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Winterräder ändern' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Winterräder entfernen' })).toBeEnabled()
  })

  it('shows an invoiced sale read-only and nothing for a margin sale with only the car', () => {
    show({ sale: withExtras, locked: true })
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    cleanup()
    expect(show({ standard: false }).container.firstChild).toBeNull()
  })

  it('says why positions cannot be added before the sale is saved', () => {
    show({ sale: undefined, saleId: '' })
    expect(addButton()).toBeDisabled()
    expect(screen.getByTestId('disabled-reason').textContent).toBe(copy.saveFirst)
  })

  it('offers no add button without the sale right', () => {
    role.value = 'ACCOUNTING'
    show()
    expect(screen.queryByRole('button', { name: copy.add })).toBeNull()
  })

  it('confirms the total with the positions, and only the price for a car alone', () => {
    const facts = { sale_price: 30000, customer_id: 'buyer-1' }
    expect(storedCarPrice(withExtras)).toBe('30000')
    expect(saleTotal(withExtras, 30000)).toBe(30095)
    expect(confirmedVehicleSale(facts, null, withExtras)).toEqual({
      sale_price: 30095,
      customer_id: 'buyer-1',
      trade_in: null,
      lines: [
        { id: 'Winterräder', description: 'Winterräder', quantity: 1, total_gross: 595 },
        { id: 'Nachlass', description: 'Nachlass', quantity: 1, total_gross: 500 },
      ],
    })
    expect(confirmedVehicleSale(facts, null, carOnly)).toEqual({ sale_price: 30000, customer_id: 'buyer-1', trade_in: null })
  })
})

describe('VehicleSaleLines accessories and internal order (AUT-4551)', () => {
  const order = { id: 'wo-1', order_number: 'WO-1', open: true }
  const tyres = line('Winterräder', 'ACCESSORY', 595, { catalog_item_id: 'item-1', internal_order: null })
  const onOrder = { ...tyres, internal_order: order }
  const withOrder = (rows: VehicleSaleLine[], open: typeof order | null = order) =>
    ({ ...sale([car, ...rows], 30595), sale_number: 'VS-1', open_internal_order: open }) as VehicleSale
  const inRouter = (value: VehicleSale, locked = false) =>
    render(
      <MemoryRouter>
        <VehicleSaleLines sale={value} saleId="sale-1" locked={locked} standard beforeChange={beforeChange} />
      </MemoryRouter>,
    )
  const createButton = () => screen.queryByRole('button', { name: copy.internalOrder.create })

  async function search(term: string) {
    vi.useFakeTimers()
    fireEvent.change(screen.getByLabelText(copy.accessory.search), { target: { value: term } })
    await act(async () => vi.advanceTimersByTime(300))
    vi.useRealTimers()
  }

  it('picks an article with its free stock and price and adds it with the catalog item', async () => {
    articles.data = [{ catalog_item_id: 'item-1', sku: 'WR-1', name: 'Winterräder 17"', free_stock: '2', unit_price_gross: '595.00' }]
    show()
    fireEvent.click(addButton())
    await search('Winter')
    const article = screen.getByRole('button', { name: /Winterräder 17/ })
    expect(article.textContent).toContain('WR-1')
    expect(article.textContent).toContain('frei: 2')
    fireEvent.click(article)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: copy.save })))
    expect(changeLine).toHaveBeenCalledWith({
      type: 'add',
      data: {
        line_type: 'ACCESSORY',
        catalog_item_id: 'item-1',
        description: 'Winterräder 17"',
        quantity: 1,
        unit_price_gross: 595,
      },
    })
  })

  it('says when no article matches and when the search fails', async () => {
    articles.data = []
    show()
    fireEvent.click(addButton())
    await search('xyz')
    expect(screen.getByRole('dialog').textContent).toContain(copy.accessory.none)
    Object.assign(articles, { data: undefined, isError: true, error: new Error('Lager nicht erreichbar') })
    await search('abc')
    expect(screen.getByRole('dialog').textContent).toContain(copy.accessory.failed)
  })

  it('creates the internal order for what is not on one yet', async () => {
    inRouter(withOrder([tyres], null))
    await act(async () => fireEvent.click(createButton()!))
    expect(beforeChange).toHaveBeenCalled()
    expect(createOrder).toHaveBeenCalledWith({ task_title: 'Zubehör und Montage VS-1' })
    expect(toast.success).toHaveBeenCalledWith('Interner Auftrag WO-1')
  })

  it('says when the internal order cannot be created', async () => {
    createOrder.mockRejectedValue(new Error('Kein Bestand'))
    inRouter(withOrder([tyres], null))
    await act(async () => fireEvent.click(createButton()!))
    expect(toast.error).toHaveBeenCalledWith(copy.internalOrder.failed)
  })

  it('offers to add to the open order, and nothing once all is on it or the sale is locked', () => {
    const fitting = line('Montage', 'FITTING', 100)
    inRouter(withOrder([onOrder, fitting]))
    expect(screen.getByRole('button', { name: copy.internalOrder.addTo })).toBeEnabled()
    cleanup()
    inRouter(withOrder([onOrder]))
    expect(createButton()).toBeNull()
    expect(screen.queryByRole('button', { name: copy.internalOrder.addTo })).toBeNull()
    expect(screen.getByRole('link', { name: 'Auftrag WO-1 offen' }).getAttribute('href')).toBe('/workshop/orders/wo-1')
    cleanup()
    inRouter(withOrder([tyres]), true)
    expect(screen.queryByRole('button')).toBeNull()
    cleanup()
    // A free-text accessory has no stock, so there is nothing to put on an order.
    inRouter(withOrder([line('Pflege', 'ACCESSORY', 50)], null))
    expect(createButton()).toBeNull()
  })

  it.each([
    [copy.internalOrder.remove, 'remove'],
    [copy.internalOrder.keep, 'keep'],
  ])('asks before removing a position of the open order: %s', async (label, internalOrder) => {
    inRouter(withOrder([onOrder]))
    fireEvent.click(screen.getByRole('button', { name: 'Winterräder entfernen' }))
    expect(changeLine).not.toHaveBeenCalled()
    const dialog = screen.getByRole('dialog')
    const confirm = within(dialog).getByRole('button', { name: copy.remove })
    expect(confirm).toBeDisabled()
    expect(within(dialog).getByTestId('disabled-reason').textContent).toBe(copy.internalOrder.choose)
    fireEvent.click(within(dialog).getByRole('radio', { name: label }))
    await act(async () => fireEvent.click(confirm))
    expect(changeLine).toHaveBeenCalledWith({ type: 'remove', lineId: 'Winterräder', internalOrder })
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('VehicleSaleLines, money paid for the buyer (AUT-4550)', () => {
  const fee = line('Zulassung', 'REGISTRATION_FEE', 180, { tax_rule: 'PASS_THROUGH', pass_through_reference: 'B-17' })

  const open = () => {
    // The Radix select needs these, which jsdom lacks.
    Element.prototype.scrollIntoView = vi.fn()
    Element.prototype.hasPointerCapture = vi.fn(() => false)
    fireEvent.click(addButton())
    return screen.getByRole('dialog', { name: copy.addTitle })
  }
  const pick = (dialog: HTMLElement, name: string, option: string) => {
    fireEvent.keyDown(within(dialog).getByRole('combobox', { name }), { key: 'ArrowDown' })
    fireEvent.click(screen.getByRole('option', { name: option }))
  }

  it('adds a registration fee only with receipt number and confirmation', async () => {
    show()
    const dialog = open()
    pick(dialog, copy.type, copy.types.REGISTRATION_FEE)
    pick(dialog, copy.taxRule, copy.passThrough)
    fireEvent.change(within(dialog).getByLabelText(copy.name), { target: { value: 'Zulassung' } })
    fireEvent.change(within(dialog).getByLabelText(copy.price), { target: { value: '180' } })
    const save = within(dialog).getByRole('button', { name: copy.save })
    expect(save).toBeDisabled()
    expect(within(dialog).getByTestId('disabled-reason').textContent).toBe(copy.passThroughIncomplete)

    fireEvent.change(within(dialog).getByLabelText(copy.receiptNumber), { target: { value: ' B-17 ' } })
    expect(save).toBeDisabled()
    fireEvent.click(within(dialog).getByRole('checkbox', { name: copy.passThroughConfirm }))
    await act(async () => fireEvent.click(save))

    expect(changeLine).toHaveBeenCalledWith({
      type: 'add',
      data: {
        line_type: 'REGISTRATION_FEE',
        description: 'Zulassung',
        quantity: 1,
        unit_price_gross: 180,
        tax_rule: 'PASS_THROUGH',
        pass_through_reference: 'B-17',
        pass_through_confirmed: true,
      },
    })
  })

  it('adds a registration fee with VAT without asking for a receipt', async () => {
    show()
    const dialog = open()
    pick(dialog, copy.type, copy.types.REGISTRATION_FEE)
    expect(within(dialog).queryByLabelText(copy.receiptNumber)).toBeNull()
    fireEvent.change(within(dialog).getByLabelText(copy.name), { target: { value: 'Zulassung' } })
    fireEvent.change(within(dialog).getByLabelText(copy.price), { target: { value: '180' } })
    await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: copy.save })))

    expect(changeLine).toHaveBeenCalledWith({
      type: 'add',
      data: { line_type: 'REGISTRATION_FEE', description: 'Zulassung', quantity: 1, unit_price_gross: 180 },
    })
  })

  it('shows the receipt on the row and offers it no discount', () => {
    show({ sale: sale([car, fee], 30000) })
    expect(screen.getByRole('list').textContent).toContain('Durchlaufend, Beleg B-17')
    const dialog = open()
    pick(dialog, copy.type, copy.types.DISCOUNT)
    fireEvent.keyDown(within(dialog).getByRole('combobox', { name: copy.target }), { key: 'ArrowDown' })
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([copy.types.VEHICLE])
  })

  it('confirms the sale price without the money paid for the buyer, which the buyer still pays', () => {
    const stored = sale([car, fee], 30000)
    expect(saleTotal(stored, 30000)).toBe(30180)
    expect(saleRevenueTotal(stored, 30000)).toBe(30000)
    expect(confirmedVehicleSale({ sale_price: 30000, customer_id: 'c-1' }, null, stored).sale_price).toBe(30000)
  })
})
