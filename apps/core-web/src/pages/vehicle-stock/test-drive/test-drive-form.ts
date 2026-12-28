import type { Customer } from '@/api/types'
import type { CreateVehicleTestDriveInput } from '@/api/vehicle-test-drives'
import { toLocalDateTimeInput } from '@/pages/workshop/loaner-datetime'

const DEFAULT_MINUTES = 30

export type TestDriveForm = {
  customer: Customer | null
  driverName: string
  startsAt: string
  endsAt: string
  plate: string
  licenceChecked: boolean
  knownDamages: string
}

export function emptyTestDriveForm(plate: string | null | undefined, now: Date = new Date()): TestDriveForm {
  const end = new Date(now.getTime() + DEFAULT_MINUTES * 60_000)
  return {
    customer: null,
    driverName: '',
    startsAt: toLocalDateTimeInput(now.toISOString()),
    endsAt: toLocalDateTimeInput(end.toISOString()),
    plate: plate ?? '',
    licenceChecked: false,
    knownDamages: '',
  }
}

/** A private customer drives themselves; for a company the person has to be typed. */
export function withCustomer(form: TestDriveForm, customer: Customer | null): TestDriveForm {
  const person = customer && customer.type !== 'COMPANY' ? `${customer.first_name} ${customer.last_name}`.trim() : ''
  return { ...form, customer, driverName: person }
}

export type TestDriveBlock = 'customer' | 'driver' | 'plate' | 'period' | 'licence'

/** The first thing that keeps the test drive from being saved; null when it can. */
export function testDriveBlock(form: TestDriveForm): TestDriveBlock | null {
  if (!form.customer) return 'customer'
  if (!form.driverName.trim()) return 'driver'
  if (!form.plate.trim()) return 'plate'
  if (!(new Date(form.endsAt) > new Date(form.startsAt))) return 'period'
  return form.licenceChecked ? null : 'licence'
}

export function testDriveInput(form: TestDriveForm & { customer: Customer }): CreateVehicleTestDriveInput {
  return {
    customerId: form.customer.id,
    driverName: form.driverName.trim(),
    startsAt: new Date(form.startsAt).toISOString(),
    endsAt: new Date(form.endsAt).toISOString(),
    plate: form.plate.trim(),
    licenceChecked: form.licenceChecked,
    knownDamages: form.knownDamages.trim() || undefined,
  }
}
