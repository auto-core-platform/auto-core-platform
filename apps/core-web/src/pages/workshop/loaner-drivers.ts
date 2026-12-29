import type { HandOverLoanerBookingPayload } from '@/api/loaner-vehicles'

/** Same cap as the API. */
export const MAX_LOANER_DRIVERS = 5

export type LoanerDriverDraft = {
  key: number
  name: string
  street: string
  zip: string
  city: string
  country: string
  licenceClass: string
  validUntil: string
  noExpiry: boolean
}

export type LoanerDriversForm = {
  /** The first driver is the booking customer: name and address are then already known. */
  customerDrives: boolean
  drivers: LoanerDriverDraft[]
  abroad: boolean
  countries: string
}

export type LoanerDriverErrors = Partial<Record<'name' | 'street' | 'zip' | 'city' | 'validUntil', 'required' | 'expired'>>

export function emptyDriver(key: number): LoanerDriverDraft {
  return { key, name: '', street: '', zip: '', city: '', country: '', licenceClass: '', validUntil: '', noExpiry: false }
}

export const EMPTY_DRIVERS_FORM: LoanerDriversForm = { customerDrives: true, drivers: [emptyDriver(0)], abroad: false, countries: '' }

export const isCustomerDriver = (form: LoanerDriversForm, index: number) => index === 0 && form.customerDrives

/** A licence is still valid on its expiry day. */
export function isLicenceExpired(driver: LoanerDriverDraft, handOverDay: string): boolean {
  return !driver.noExpiry && driver.validUntil !== '' && driver.validUntil < handOverDay
}

export function validateLoanerDriver(driver: LoanerDriverDraft, isCustomer: boolean, handOverDay: string): LoanerDriverErrors {
  const errors: LoanerDriverErrors = {}
  if (!isCustomer) {
    for (const field of ['name', 'street', 'zip', 'city'] as const) {
      if (!driver[field].trim()) errors[field] = 'required'
    }
  }
  if (!driver.noExpiry && !driver.validUntil) errors.validUntil = 'required'
  else if (isLicenceExpired(driver, handOverDay)) errors.validUntil = 'expired'
  return errors
}

export function loanerDriversPayload(form: LoanerDriversForm): Pick<HandOverLoanerBookingPayload, 'drivers' | 'abroadAllowed' | 'abroadCountries'> {
  const text = (value: string) => value.trim() || undefined
  return {
    drivers: form.drivers.map((driver, index) => ({
      ...(isCustomerDriver(form, index)
        ? { isCustomer: true }
        : {
            name: text(driver.name),
            addressStreet: text(driver.street),
            addressZip: text(driver.zip),
            addressCity: text(driver.city),
            addressCountry: text(driver.country),
          }),
      licenceClass: text(driver.licenceClass),
      ...(driver.noExpiry ? { licenceNoExpiry: true } : { licenceValidUntil: driver.validUntil || undefined }),
    })),
    abroadAllowed: form.abroad,
    abroadCountries: form.abroad ? text(form.countries) : undefined,
  }
}
