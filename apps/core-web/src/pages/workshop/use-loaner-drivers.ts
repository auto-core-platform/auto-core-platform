import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSiteDay } from '@/hooks/use-site-day'
import { DEFAULT_SITE_TIMEZONE } from '@/lib/credit-note-date'
import { formatLocalDateInZone } from '@/lib/format/timezone'
import {
  EMPTY_DRIVERS_FORM,
  emptyDriver,
  isCustomerDriver,
  isLicenceExpired,
  validateLoanerDriver,
  type LoanerDriverDraft,
  type LoanerDriversForm,
} from './loaner-drivers'

/** Driver, licence and abroad part of the hand-over; `handedOverAt` is the entered time, undefined for now. */
export function useLoanerDrivers(handedOverAt: string | undefined) {
  const { t } = useTranslation('workshop')
  const today = useSiteDay()
  const day = handedOverAt ? formatLocalDateInZone(new Date(handedOverAt), DEFAULT_SITE_TIMEZONE) : today
  const [form, setForm] = useState<LoanerDriversForm>(EMPTY_DRIVERS_FORM)
  const [nextKey, setNextKey] = useState(1)
  const [showErrors, setShowErrors] = useState(false)
  const [licenceChecked, setLicenceChecked] = useState(false)

  const errors = form.drivers.map((driver, index) => {
    const found = validateLoanerDriver(driver, isCustomerDriver(form, index), day)
    // An expired licence shows at once; missing entries only after a save attempt.
    if (showErrors) return found
    return found.validUntil === 'expired' ? { validUntil: found.validUntil } : {}
  })
  const countriesMissing = form.abroad && !form.countries.trim()

  return {
    licenceChecked,
    setLicenceChecked,
    form,
    errors,
    countriesError: showErrors && countriesMissing,
    /** Why the hand-over cannot be saved: an expired licence comes before `otherReason`. */
    blockedReason: (otherReason: string | null) =>
      form.drivers.some((driver) => isLicenceExpired(driver, day)) ? t('loaner.drivers.expiredReason') : otherReason,
    dirty: form !== EMPTY_DRIVERS_FORM || licenceChecked,
    update: (patch: Partial<Omit<LoanerDriversForm, 'drivers'>>) => setForm((prev) => ({ ...prev, ...patch })),
    updateDriver: (key: number, patch: Partial<LoanerDriverDraft>) =>
      setForm((prev) => ({ ...prev, drivers: prev.drivers.map((d) => (d.key === key ? { ...d, ...patch } : d)) })),
    addDriver: () => {
      setForm((prev) => ({ ...prev, drivers: [...prev.drivers, emptyDriver(nextKey)] }))
      setNextKey(nextKey + 1)
    },
    removeDriver: (key: number) => setForm((prev) => ({ ...prev, drivers: prev.drivers.filter((d) => d.key !== key) })),
    validate: () => {
      setShowErrors(true)
      return (
        !countriesMissing &&
        form.drivers.every((driver, index) => Object.keys(validateLoanerDriver(driver, isCustomerDriver(form, index), day)).length === 0)
      )
    },
  }
}

export type LoanerDrivers = ReturnType<typeof useLoanerDrivers>
