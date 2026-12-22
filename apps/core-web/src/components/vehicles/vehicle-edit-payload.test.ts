import { describe, expect, it } from 'vitest'
import {
  buildVehicleEdit,
  buildVehiclePayload,
  findFieldConflicts,
  formValuesFromVehicle,
  rebaseVehicle,
  regulatoryFromVehicle,
  type EditedVehicle,
} from './vehicle-edit-payload'

const owner = { id: 'cust-1', first_name: 'Max', last_name: 'Mustermann' } as NonNullable<EditedVehicle['customer']>

const base = {
  id: 'veh-1',
  make: 'VW ',
  model: 'Zweier',
  year: 2019,
  vin: 'old vin',
  plate: 'W-ZWEI1',
  first_registration_date: '2019-05-01T00:00:00.000Z',
  customer: owner,
} as EditedVehicle

const unchanged = () => buildVehiclePayload(formValuesFromVehicle(base), regulatoryFromVehicle(base), owner)

describe('vehicle edit payload (AUT-3634)', () => {
  it('sends nothing for an untouched form, even with untidy stored values', () => {
    expect(buildVehicleEdit(unchanged(), base)).toBeNull()
  })

  it('sends only the changed field with the value seen before, never the fixed owner', () => {
    expect(buildVehicleEdit({ ...unchanged(), engine_code: 'CUUB' }, base)).toEqual({
      engine_code: 'CUUB',
      expected_values: { engine_code: null },
    })
  })

  it('never sends the owner of a vehicle that has one, whatever the form holds', () => {
    const withoutPick = buildVehiclePayload(formValuesFromVehicle(base), regulatoryFromVehicle(base), null)

    expect(buildVehicleEdit(withoutPick, base)).toBeNull()
  })

  it('fills an annual vehicle as checked and sends the box with its seen value', () => {
    const annual = { ...base, pickerl_annual: true }
    const form = formValuesFromVehicle(annual)

    expect(form.pickerl_annual).toBe(true)
    expect(
      buildVehicleEdit(buildVehiclePayload({ ...form, pickerl_annual: false }, regulatoryFromVehicle(annual), owner), annual),
    ).toEqual({ pickerl_annual: false, expected_values: { pickerl_annual: true } })
  })

  it('expects false, never null, for a vehicle without a stored annual flag', () => {
    expect(buildVehicleEdit({ ...unchanged(), pickerl_annual: true }, base)?.expected_values).toEqual({ pickerl_annual: false })
  })

  it('reports only fields that someone else moved to a third value', () => {
    const edit = buildVehicleEdit({ ...unchanged(), model: 'Dreier', engine_code: 'CUUB', first_registration_date: '2020-02-02' }, base)!
    const current = { ...base, model: 'Vierer', engine_code: 'CUUB', first_registration_date: '2019-05-01T00:00:00.000Z' }

    const conflicts = findFieldConflicts(edit, current)

    expect(conflicts).toEqual([{ field: 'model', mine: 'Dreier', theirs: 'Vierer' }])
    // Saving again overwrites knowingly: the stored value is now the one seen.
    const rebased = rebaseVehicle(base, current, conflicts)
    expect(buildVehicleEdit({ ...unchanged(), model: 'Dreier' }, rebased)?.expected_values).toEqual({ model: 'Vierer' })
    expect(buildVehicleEdit({ ...unchanged(), model: 'Vierer' }, rebased)).toBeNull()
  })

  it('takes the other owner into the base on an owner conflict', () => {
    const ownerless = { ...base, customer: null }
    const theirs = { ...owner, id: 'cust-2' }
    const edit = buildVehicleEdit(buildVehiclePayload(formValuesFromVehicle(base), regulatoryFromVehicle(base), owner), ownerless)!
    const current = { ...base, customer: theirs }

    const conflicts = findFieldConflicts(edit, current)

    expect(conflicts).toEqual([{ field: 'customer_id', mine: 'cust-1', theirs: 'cust-2' }])
    expect(rebaseVehicle(ownerless, current, conflicts).customer).toBe(theirs)
  })
})
