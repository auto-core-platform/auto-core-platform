import { useEffect, useRef, useState } from 'react'
import type { BookingFieldErrors } from './booking-errors'
import type { BookingField } from './booking-validation'

/** The inline errors of the booking form. `attempt` counts failed submits, so the same error is focused again. */
export function useBookingIssues() {
  const [state, setState] = useState<{ errors: BookingFieldErrors; attempt: number }>({ errors: {}, attempt: 0 })

  const show = (errors: BookingFieldErrors) => setState((current) => ({ errors, attempt: current.attempt + 1 }))
  const clear = (...fields: BookingField[]) =>
    setState((current) => {
      if (!fields.some((field) => current.errors[field])) return current
      const errors = { ...current.errors }
      for (const field of fields) delete errors[field]
      return { ...current, errors }
    })
  const reset = () => setState((current) => ({ ...current, errors: {} }))

  return { errors: state.errors, attempt: state.attempt, show, clear, reset }
}

/** The control to focus for an invalid element: itself, or the first input of an invalid group. */
function focusTarget(invalid: HTMLElement): HTMLElement {
  if (invalid.matches('input, textarea')) return invalid
  return invalid.querySelector<HTMLElement>('input') ?? invalid
}

/**
 * After a failed submit, brings the first error of the form on screen and focuses it: the first invalid field, else
 * the general error message.
 */
export function useFocusFirstError(attempt: number) {
  const ref = useRef<HTMLFormElement>(null)
  useEffect(() => {
    if (attempt === 0) return
    const invalid = ref.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-booking-error]')
    if (!invalid) return
    const target = focusTarget(invalid)
    // A block taller than half the screen (the calendar) starts at the top, so its message stays visible.
    target.scrollIntoView?.({ block: target.offsetHeight > window.innerHeight / 2 ? 'start' : 'center' })
    target.focus({ preventScroll: true })
  }, [attempt])
  return ref
}
