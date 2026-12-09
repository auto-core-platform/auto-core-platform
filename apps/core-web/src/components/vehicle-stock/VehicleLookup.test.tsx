import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VehicleLookup } from './VehicleLookup'
import { applyLookupFields, type LookupFields } from '@/lib/vehicle-lookup'
import type { Customer } from '@/api/types'
import { deVehicleStock } from '@/test/de-vehicleStock'

const lookup = vi.hoisted(() => ({ search: vi.fn(), owned: vi.fn() }))
vi.mock('@/api/vehicle-lookup', () => ({
  useVehicleLookup: (search: string, enabled: boolean) => lookup.search(search, enabled),
  useCustomerVehicles: (id: string | null) => lookup.owned(id),
}))

const golf = {
  id: 'veh-1',
  vin: 'WVWZZZ1KZAW123456',
  make: 'Volkswagen',
  model: 'Golf VII',
  year: 2018,
  plate: 'W-12345AB',
  first_registration_date: '2018-05-04',
  mileage: 98000,
  color: 'Schwarz',
}
const polo = { ...golf, id: 'veh-2', model: 'Polo', plate: 'W-22222CD', vin: 'WVWZZZ1KZAW222222' }
const customer = { id: 'cust-1', type: 'PRIVATE', first_name: 'Max', last_name: 'Mustermann', email: '' } as Customer

type Form = LookupFields
const emptyForm: Form = { vin: '', make: '', model: '', year: '', plate: '', firstRegistrationDate: '', mileage: '', color: '' }

function Host({ initial = emptyForm, owner = customer }: { initial?: Form; owner?: Customer | null }) {
  const [form, setForm] = useState(initial)
  const [onApply] = useState(() => (fields: LookupFields, mode: 'all' | 'empty') =>
    setForm((current) => applyLookupFields(current, fields, mode)))
  return (
    <div>
      <input aria-label="vin" value={form.vin} onChange={(e) => setForm({ ...form, vin: e.target.value })} />
      <input aria-label="model" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
      <div aria-label="form" role="note">{JSON.stringify(form)}</div>
      <VehicleLookup customer={owner} vin={form.vin} disabled={false} autofill onApply={onApply} />
    </div>
  )
}

const formState = () => JSON.parse(screen.getByLabelText('form').textContent ?? '{}') as Form

function mockVehicles({ owned = [] as unknown[], byVin = [] as unknown[], isError = false } = {}) {
  lookup.owned.mockImplementation(() => ({ vehicles: owned, isError }))
  lookup.search.mockImplementation(() => ({ vehicles: byVin, isError: false }))
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

// The happy paths (pick, VIN takeover, unknown VIN) are covered by e2e/vehicle-lookup.spec.ts.
describe('VehicleLookup', () => {
  it('shows an error when the customer vehicles cannot be loaded', () => {
    mockVehicles({ isError: true })
    render(<Host />)
    expect(screen.getByText(deVehicleStock.lookup.failed).textContent).toBe(deVehicleStock.lookup.failed)
  })

  it('shows nothing for a customer without vehicles', () => {
    mockVehicles()
    render(<Host />)
    expect(screen.queryByRole('group')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('lets the user pick another vehicle after a VIN match', () => {
    mockVehicles({ owned: [golf, polo], byVin: [golf] })
    render(<Host />)
    fireEvent.change(screen.getByLabelText('vin'), { target: { value: golf.vin } })
    expect(formState().model).toBe('Golf VII')
    fireEvent.click(screen.getByRole('button', { name: /Polo · W-22222CD/ }))
    expect(formState()).toMatchObject({ model: 'Polo', plate: 'W-22222CD', vin: polo.vin })
  })

  it('applies the same VIN again after it was cleared', () => {
    mockVehicles({ byVin: [golf] })
    render(<Host owner={null} />)
    const vin = screen.getByLabelText('vin')
    fireEvent.change(vin, { target: { value: golf.vin } })
    fireEvent.change(screen.getByLabelText('model'), { target: { value: '' } })
    fireEvent.change(vin, { target: { value: '' } })
    fireEvent.change(vin, { target: { value: golf.vin } })
    expect(formState().model).toBe('Golf VII')
  })
})
