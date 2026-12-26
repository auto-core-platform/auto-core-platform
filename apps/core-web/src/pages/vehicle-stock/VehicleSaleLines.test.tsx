import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { VehicleSale, VehicleSaleLine } from '@/api/vehicle-stock'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { registerGermanUiForTests } from '@/test/german-ui'
import { confirmedVehicleSale } from './vehicle-sale-confirm'
import { saleTotal, storedCarPrice } from './vehicle-sale-lines'
import { VehicleSaleLines } from './VehicleSaleLines'
import deVehicleStock from '../../../../../locales/de/vehicleStock.json'

const { changeLine, role } = vi.hoisted(() => ({ changeLine: vi.fn(), role: { value: 'SALES' as 'SALES' | 'ACCOUNTING' } }))

vi.mock('@/api/vehicle-stock', () => ({ useChangeVehicleSaleLine: () => ({ mutateAsync: changeLine }) }))
vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => accessForRole(role.value) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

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
