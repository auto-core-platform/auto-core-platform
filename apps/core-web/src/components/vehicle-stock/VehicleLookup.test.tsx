import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VehicleLookup } from './VehicleLookup'
import { applyLookupFields, type LookupFields } from '@/lib/vehicle-lookup'
import type { Customer } from '@/api/types'
import { deVehicleStock } from '@/test/de-vehicleStock'

const lookup = vi.hoisted(() => ({ search: vi.fn() }))
vi.mock('@/api/vehicle-lookup', () => ({
  useVehicleLookup: (search: string, enabled: boolean) => lookup.search(search, enabled),
}))

const golf = {
  id: 'veh-1',
  customer_id: 'cust-1',
  vin: 'WVWZZZ1KZAW123456',
  make: 'Volkswagen',
  model: 'Golf VII',
  year: 2018,
  plate: 'W-12345AB',
  first_registration_date: '2018-05-04',
}
const foreignGolf = { ...golf, id: 'veh-2', customer_id: 'cust-2', plate: 'W-99999ZZ' }
const customer = { id: 'cust-1', type: 'PRIVATE', first_name: 'Max', last_name: 'Mustermann', email: '' } as Customer

type Form = { vin: string; make: string; model: string; year: string; plate: string; firstRegistrationDate: string }
const emptyForm: Form = { vin: '', make: '', model: '', year: '', plate: '', firstRegistrationDate: '' }

function Host({ initial = emptyForm, owner = customer }: { initial?: Form; owner?: Customer | null }) {
  const [form, setForm] = useState(initial)
  const [onApply] = useState(() => (fields: LookupFields, mode: 'all' | 'empty') =>
    setForm((current) => applyLookupFields(current, fields, mode)))
  return (
    <div>
      <input aria-label="vin" value={form.vin} onChange={(e) => setForm({ ...form, vin: e.target.value })} />
      <div aria-label="form" role="note">{JSON.stringify(form)}</div>
      <VehicleLookup customer={owner} vin={form.vin} disabled={false} onApply={onApply} />
    </div>
  )
}

const formState = () => JSON.parse(screen.getByLabelText('form').textContent ?? '{}') as Form

function mockVehicles(vehicles: unknown[], isError = false) {
  lookup.search.mockImplementation(() => ({ vehicles, isError, isLoading: false }))
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('VehicleLookup', () => {
  it('offers only the customer vehicles and fills every field on click', () => {
    mockVehicles([golf, foreignGolf])
    render(<Host />)
    expect(screen.queryByRole('button', { name: /W-99999ZZ/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Golf VII · W-12345AB/ }))
    expect(formState()).toEqual({
      vin: 'WVWZZZ1KZAW123456',
      make: 'Volkswagen',
      model: 'Golf VII',
      year: '2018',
      plate: 'W-12345AB',
      firstRegistrationDate: '2018-05-04',
    })
    expect(screen.getByRole('status').textContent).toBe(deVehicleStock.lookup.applied)
  })

  it('fills only the empty fields when a known VIN is typed', () => {
    mockVehicles([golf])
    render(<Host initial={{ ...emptyForm, make: 'Typed make' }} owner={null} />)
    fireEvent.change(screen.getByLabelText('vin'), { target: { value: 'wvwzzz1kzaw123456' } })
    expect(formState()).toMatchObject({ make: 'Typed make', model: 'Golf VII', year: '2018', plate: 'W-12345AB' })
    expect(screen.getByRole('status').textContent).toBe(deVehicleStock.lookup.applied)
  })

  it('shows nothing for an unknown VIN or a customer without vehicles', () => {
    mockVehicles([])
    render(<Host />)
    fireEvent.change(screen.getByLabelText('vin'), { target: { value: 'WVWZZZ1KZAW123456' } })
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByRole('group')).toBeNull()
    expect(formState().make).toBe('')
  })

  it('shows an error when the search fails', () => {
    mockVehicles([], true)
    render(<Host />)
    expect(screen.getByText(deVehicleStock.lookup.failed).textContent).toBe(deVehicleStock.lookup.failed)
  })
})
