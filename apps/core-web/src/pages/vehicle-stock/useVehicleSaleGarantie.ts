import { useState } from 'react'
import { parseGarantieMonths } from '@/lib/vehicle-sale-warranty'

/** Garantie duration and terms of a sale form; the terms only apply with a duration. */
export function useVehicleSaleGarantie() {
  const [garantieMonthsInput, setGarantieMonthsInput] = useState('')
  const [garantieTerms, setGarantieTerms] = useState('')
  const garantie = parseGarantieMonths(garantieMonthsInput)

  const changeGarantieMonths = (value: string) => {
    setGarantieMonthsInput(value)
    // Clearing the duration clears the terms.
    if (value.trim() === '') setGarantieTerms('')
  }

  return { garantieMonthsInput, setGarantieMonthsInput, garantieTerms, setGarantieTerms, garantie, changeGarantieMonths }
}
