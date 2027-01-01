import { fireEvent, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { useForm, type UseFormReturn } from 'react-hook-form'
import { beforeAll, describe, expect, it } from 'vitest'
import { changeUiLanguage } from '@/lib/i18n'
import type { SalesOrderItem } from '@/api/types'
import { SalesOrderCoreLine } from './SalesOrderCoreLine'
import { isAboveWalkInLimit } from './useWalkInSaleDraft'
import { mergeSalesOrderLines } from './sales-order-line-merge'
import { orderItemsToForm, type SalesOrderForm, type SalesOrderItemForm } from './sales-order-form'
import { toSalesOrderPayload } from './SalesOrderCreate'
import type { CoreOrder } from './sales-order-core-lines'

const stored = (over: Partial<SalesOrderItem> & { id: string }) =>
  ({ description: 'Starterbatterie', quantity: '1', unit_price: '100', tax_rate: 19, total: '100', ...over }) as SalesOrderItem

const battery = stored({ id: 'part', starter_battery: true })
const deposit = stored({ id: 'dep', description: 'Batteriepfand', unit_price: '6.30', total: '6.30', linked_line_id: 'part', line_kind: 'BATTERY_DEPOSIT' })

const current: { form?: UseFormReturn<SalesOrderForm> } = {}
function Harness({ order, quantity = 1 }: { order: CoreOrder; quantity?: number }) {
  const form = useForm<SalesOrderForm>({
    defaultValues: {
      customer_id: 'c',
      vehicle_id: '',
      notes: '',
      items: [{ order_item_id: 'part', description: 'Starterbatterie', quantity, unit_price: 100 }],
    },
  })
  useEffect(() => {
    current.form = form
  }, [form])
  return <SalesOrderCoreLine form={form} index={0} order={order} />
}
const values = () => toSalesOrderPayload(current.form!.getValues()).items[0]

beforeAll(() => changeUiLanguage('de'))

describe('core line of a sales order line (AUT-4908)', () => {
  it('WHEN a battery is sold in Germany THEN the line asks whether the old one came back', () => {
    render(<Harness order={{ items: [battery], core_line_country: 'DE' }} />)
    expect(screen.getByRole('group', { name: 'Alte Batterie zurück?' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Ja' })).not.toBeChecked()
    expect(screen.getByRole('radio', { name: 'Nein' })).not.toBeChecked()
    expect(values()).not.toHaveProperty('returned_core_quantity')

    fireEvent.click(screen.getByRole('radio', { name: 'Nein' }))
    expect(values().returned_core_quantity).toBe(0)
  })

  it('WHEN one of three old batteries comes back THEN that number is sent', () => {
    render(<Harness order={{ items: [battery], core_line_country: 'DE' }} quantity={3} />)
    fireEvent.click(screen.getByRole('radio', { name: 'Ja' }))
    expect(values().returned_core_quantity).toBe(3)

    const count = screen.getByLabelText('Zurückgegeben')
    fireEvent.change(count, { target: { value: '1' } })
    expect(values().returned_core_quantity).toBe(1)
    // More than were sold is not taken.
    fireEvent.change(count, { target: { value: '4' } })
    expect(values().returned_core_quantity).toBe(1)
  })

  it('WHEN a battery is sold in Austria THEN there is no question, only an optional deposit without BattDG wording', () => {
    const { container } = render(<Harness order={{ items: [battery], core_line_country: 'AT' }} />)
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    expect(container).not.toHaveTextContent('Alte Batterie')
    expect(container).not.toHaveTextContent('BattDG')
    const amount = screen.getByLabelText('Batteriepfand netto je Stück (optional)')

    fireEvent.change(amount, { target: { value: '0' } })
    expect(screen.getByRole('alert')).toHaveTextContent('Pfand muss größer als 0 sein')

    fireEvent.change(amount, { target: { value: '5,50' } })
    expect(values().deposit_unit_net).toBe(5.5)
    fireEvent.change(amount, { target: { value: '' } })
    expect(values().deposit_unit_net).toBeNull()
  })

  it('WHEN the old part of an exchange part comes back at once THEN the core charge is taken off', () => {
    const part = stored({ id: 'part', line_kind: 'PART_EXCHANGE', core_charge_unit_net: '50.00' })
    render(<Harness order={{ items: [part] }} />)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Altteil sofort zurück' }))
    expect(values().core_charge_removed).toBe(true)
  })

  it('WHEN the order has a deposit line THEN it stands below its part with quantity, price and sum', () => {
    render(<Harness order={{ items: [battery, deposit], core_line_country: 'DE' }} />)
    expect(screen.getByTestId('sales-order-linked-line')).toHaveTextContent('Batteriepfand · 1 × 6,306,30')
  })

  it('WHEN a line is no battery and no exchange part THEN nothing is added to it', () => {
    const { container } = render(<Harness order={{ items: [stored({ id: 'part' })] }} />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('linked lines stay out of the form (AUT-4908)', () => {
  const rows = orderItemsToForm([{ ...battery, returned_core_quantity: '0.000' }, deposit])

  it('WHEN an order is loaded THEN only the part is a row and keeps its answer', () => {
    expect(rows).toHaveLength(1)
    expect(rows[0].returned_core_quantity).toBe(0)
  })

  it('WHEN the user answers while another person changes the line THEN both changes stay', () => {
    const base: SalesOrderItemForm[] = orderItemsToForm([battery])
    const mine = [{ ...base[0], returned_core_quantity: 0 }]
    const theirs = [{ ...base[0], quantity: 2 }]
    const { items, notes } = mergeSalesOrderLines(base, mine, theirs)
    expect(items[0]).toMatchObject({ quantity: 2, returned_core_quantity: 0 })
    expect(notes).toEqual([])
  })

  it('WHEN the deposit lifts a walk-in sale over the limit THEN it is above the limit', () => {
    const items = [{ order_item_id: 'part', description: 'x', quantity: 1, unit_price: 100, tax_rate: 19 }]
    expect(isAboveWalkInLimit(items, '120.00')).toBe(false)
    expect(isAboveWalkInLimit(items, '120.00', { items: [battery, deposit] })).toBe(true)
  })
})
