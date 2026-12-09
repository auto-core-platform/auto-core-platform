import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { useForm } from 'react-hook-form'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as customersApi from '@/api/customers'
import { Form } from '@/components/ui/form'
import { deSales } from '@/test/de-sales'
import { vehicleOptionLabel, type SalesOrderForm } from './sales-order-form'
import { SalesOrderVehicleField } from './SalesOrderVehicleField'

vi.mock('@/api/customers')

const golf = { id: 'veh-1', make: 'VW', model: 'Golf', plate: 'W-12345A' }
const polo = { id: 'veh-2', make: 'VW', model: 'Polo', plate: null }

function Harness({ customerId }: { customerId: string }) {
  const form = useForm<SalesOrderForm>({ defaultValues: { customer_id: customerId, vehicle_id: '', notes: '', items: [] } })
  return (
    <Form {...form}>
      <SalesOrderVehicleField form={form} />
    </Form>
  )
}

const mockCustomer = (vehicles: unknown[]) =>
  (customersApi.useCustomer as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
    data: { id: 'cust-1', vehicles },
  })

describe('SalesOrderVehicleField', () => {
  afterEach(() => cleanup())

  it('labels a vehicle by plate, falling back to make and model', () => {
    expect(vehicleOptionLabel(golf)).toBe('W-12345A · VW Golf')
    expect(vehicleOptionLabel(polo)).toBe('VW Polo')
  })

  it('preselects the only vehicle of the customer', async () => {
    mockCustomer([golf])
    render(<Harness customerId="cust-1" />)
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveTextContent('W-12345A'))
  })

  it('leaves several vehicles unselected until the user picks one', () => {
    mockCustomer([golf, polo])
    render(<Harness customerId="cust-1" />)
    expect(screen.getByRole('combobox')).toBeInTheDocument()
    expect(screen.getByRole('combobox')).toHaveTextContent(deSales.orders.create.vehicleNone)
  })

  it.each([
    { name: 'a customer without vehicles', customerId: 'cust-1', vehicles: [] },
    { name: 'no customer', customerId: '', vehicles: [golf] },
  ])('renders no select for $name', ({ customerId, vehicles }) => {
    mockCustomer(vehicles)
    render(<Harness customerId={customerId} />)
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })
})
