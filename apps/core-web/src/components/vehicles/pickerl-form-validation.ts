import { todayInputValue } from '@/lib/date-utils'

export type PickerlFormValues = {
  inspectedOn: string
  dueYear: string
  dueMonth: string
}

export type PickerlFieldErrorCode =
  | 'inspectedOnRequired'
  | 'INSPECTION_RECORD_INSPECTED_ON_IN_FUTURE'
  | 'dueYearRequired'
  | 'dueMonthRequired'
  | 'INSPECTION_RECORD_PLAKETTE_BEFORE_INSPECTION'

export type PickerlFieldErrors = Partial<Record<'inspectedOn' | 'dueYear' | 'dueMonth', PickerlFieldErrorCode>>

const PICKERL_YEAR_SPAN = 4

/** Year choices: inspection year … +4, plus the current value when it lies outside (e.g. a server suggestion). */
export function pickerlYearOptions(inspectedOn: string, currentYear: string): string[] {
  const base = Number.parseInt(inspectedOn.slice(0, 4), 10)
  const years = Number.isNaN(base)
    ? []
    : Array.from({ length: PICKERL_YEAR_SPAN + 1 }, (_, index) => String(base + index))
  return currentYear && !years.includes(currentYear) ? [...years, currentYear].sort() : years
}

/** Checks the form before it is sent, so the user sees the bad field instead of a generic request error. */
export function validatePickerlForm(form: PickerlFormValues, now: Date = new Date()): PickerlFieldErrors {
  const errors: PickerlFieldErrors = {}
  const year = Number.parseInt(form.dueYear, 10)
  const month = Number.parseInt(form.dueMonth, 10)
  if (!form.inspectedOn) {
    errors.inspectedOn = 'inspectedOnRequired'
  } else if (form.inspectedOn > todayInputValue(now)) {
    errors.inspectedOn = 'INSPECTION_RECORD_INSPECTED_ON_IN_FUTURE'
  }
  if (Number.isNaN(year)) {
    errors.dueYear = 'dueYearRequired'
  }
  if (Number.isNaN(month) || month < 1 || month > 12) {
    errors.dueMonth = 'dueMonthRequired'
  }
  if (!errors.inspectedOn && !errors.dueYear && !errors.dueMonth) {
    const inspectedYear = Number.parseInt(form.inspectedOn.slice(0, 4), 10)
    const inspectedMonth = Number.parseInt(form.inspectedOn.slice(5, 7), 10)
    if (year * 12 + month < inspectedYear * 12 + inspectedMonth) {
      errors.dueMonth = 'INSPECTION_RECORD_PLAKETTE_BEFORE_INSPECTION'
    }
  }
  return errors
}

/** Field that a backend business-rule code belongs to. */
export function pickerlFieldForServerCode(code: string | undefined): keyof PickerlFieldErrors | null {
  if (code === 'INSPECTION_RECORD_INSPECTED_ON_IN_FUTURE') return 'inspectedOn'
  if (code === 'INSPECTION_RECORD_PLAKETTE_BEFORE_INSPECTION') return 'dueMonth'
  return null
}
