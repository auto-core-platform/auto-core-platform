import { cleanup, render, screen } from '@testing-library/react'
import { useForm, type UseFormReturn } from 'react-hook-form'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent } from '@testing-library/react'

import deCustomers from '../../../../../locales/de/customers.json'
import type { Customer } from '@/api/types'
import { Form } from '@/components/ui/form'
import { CustomerPartsPricingFields, offeredPartsGroups } from './CustomerPartsPricingFields'

const groups = [
  { id: 'g1', code: 'WERK', name: 'Werkstatt', is_active: true },
  { id: 'g2', code: 'ALT', name: 'Alt', is_active: false },
]

vi.mock('@/api/parts-pricing', () => ({ usePartsPriceGroups: () => ({ data: groups }) }))

const texts = deCustomers.dialog.partsPriceGroup

function renderFields(values: Partial<Customer>, isNew: boolean) {
  const holder: { form?: UseFormReturn<Partial<Customer>> } = {}
  function Host() {
    const form = useForm<Partial<Customer>>({ defaultValues: values })
    holder.form = form
    return (
      <Form {...form}>
        <CustomerPartsPricingFields control={form.control} enabled isNew={isNew} />
      </Form>
    )
  }
  render(<Host />)
  return holder
}

describe('CustomerPartsPricingFields', () => {
  afterEach(cleanup)

  it('leaves the group of a new customer to the default group and prints the discount', () => {
    const holder = renderFields({}, true)

    expect(screen.getByTestId('customer-parts-price-group-select')).toHaveTextContent(texts.automatic)
    expect(screen.getByRole('checkbox', { name: texts.showDiscount })).toBeChecked()
    expect(holder.form?.getValues('parts_price_group_id')).toBeUndefined()
  })

  it('shows the stored choice of a customer without a group and switches the printed discount off', () => {
    const holder = renderFields({ parts_price_group_id: null, show_parts_discount: true }, false)
    expect(screen.getByTestId('customer-parts-price-group-select')).toHaveTextContent(texts.none)

    fireEvent.click(screen.getByRole('checkbox', { name: texts.showDiscount }))

    expect(holder.form?.getValues('show_parts_discount')).toBe(false)
  })

  it('changes the group of a customer and clears it again', () => {
    Element.prototype.scrollIntoView = vi.fn()
    const holder = renderFields({ parts_price_group_id: null }, false)
    const choose = (name: string) => {
      fireEvent.keyDown(screen.getByTestId('customer-parts-price-group-select'), { key: 'ArrowDown' })
      fireEvent.keyDown(screen.getByRole('option', { name }), { key: 'Enter' })
    }

    choose('WERK · Werkstatt')
    expect(holder.form?.getValues('parts_price_group_id')).toBe('g1')

    choose(texts.none)
    expect(holder.form?.getValues('parts_price_group_id')).toBeNull()
  })

  it('offers a deactivated group only to the customer who has it', () => {
    expect(offeredPartsGroups(groups as never, null).map((group) => group.id)).toEqual(['g1'])
    expect(offeredPartsGroups(groups as never, 'g2').map((group) => group.id)).toEqual(['g1', 'g2'])
  })
})
