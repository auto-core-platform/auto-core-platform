import { render, screen } from '@testing-library/react'
import { useForm } from 'react-hook-form'
import { describe, expect, it, vi } from 'vitest'
import { Form } from '@/components/ui/form'
import type { Customer } from '@/api/types'
import deCustomers from '../../../../../locales/de/customers.json'
import type { LaborPriceGroup } from '@/api/labor'
import { CustomerPriceGroupField, offeredPriceGroups } from './CustomerPriceGroupField'

vi.mock('@/api/parts-pricing', () => ({ usePartsPriceGroups: () => ({ data: [] }) }))
vi.mock('@/api/labor', () => ({
  useLaborPriceGroups: () => ({
    data: [
      { id: 'g1', code: 'SYN-A', name: 'Active', hourly_rate: 95.5, is_active: true },
      { id: 'g2', code: 'SYN-B', name: 'Retired', hourly_rate: 80, is_active: false },
      { id: 'g3', code: 'SYN-C', name: 'Kept', hourly_rate: 70, is_active: false },
    ],
  }),
}))

function Harness({ value }: { value: string | null }) {
  const form = useForm<Partial<Customer>>({ defaultValues: { labor_price_group_id: value } })
  return (
    <Form {...form}>
      <CustomerPriceGroupField control={form.control} enabled />
    </Form>
  )
}

describe('CustomerPriceGroupField', () => {
  it('offers active groups only and keeps the deactivated current one as value', async () => {
    render(<Harness value="g3" />)
    const trigger = screen.getByTestId('customer-price-group-select')
    expect(trigger).toHaveTextContent('SYN-C')
    expect(trigger).toHaveTextContent(deCustomers.dialog.priceGroup.inactiveSuffix)

    const groups = [
      { id: 'g1', is_active: true },
      { id: 'g2', is_active: false },
      { id: 'g3', is_active: false },
    ] as LaborPriceGroup[]
    expect(offeredPriceGroups(groups, 'g3').map((group) => group.id)).toEqual(['g1', 'g3'])
    expect(offeredPriceGroups(groups, null).map((group) => group.id)).toEqual(['g1'])
  })

  it('shows none when no group is assigned', () => {
    render(<Harness value={null} />)
    expect(screen.getByTestId('customer-price-group-select')).toHaveTextContent(deCustomers.dialog.priceGroup.none)
  })
})
