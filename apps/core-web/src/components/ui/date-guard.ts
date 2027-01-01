import type { FormEvent } from 'react'

/** Marker of the text input of a DateField; the guards below look for it. */
export const DATE_FIELD_ATTRIBUTE = 'data-date-field'

/**
 * Set on that input while its text is no date, so the parent still has the previous one. A date outside min or max does
 * not set it: the parent gets that date, and the screen's own range check names the problem.
 */
export const DATE_UNREAD_ATTRIBUTE = 'data-date-unread'

/** Set on that input while its date is closed for booking (AUT-4901): the reason stands at the field, nothing is sent. */
export const DATE_REFUSED_ATTRIBUTE = 'data-date-refused'

type DateScope = Element | Document

function dateFields(scope: DateScope | null | undefined): HTMLInputElement[] {
  return Array.from(scope?.querySelectorAll<HTMLInputElement>(`input[${DATE_FIELD_ATTRIBUTE}]`) ?? [])
}

function showAt(field: HTMLInputElement | undefined): boolean {
  if (!field) return false
  field.focus()
  field.reportValidity()
  return true
}

function unreadDateField(scope: DateScope): HTMLInputElement | undefined {
  return dateFields(scope).find((field) => field.hasAttribute(DATE_UNREAD_ATTRIBUTE))
}

/** The field that holds a submit: its text is no date, or its day is closed. */
function heldDateField(scope: DateScope): HTMLInputElement | undefined {
  return dateFields(scope).find((field) => field.hasAttribute(DATE_UNREAD_ATTRIBUTE) || field.hasAttribute(DATE_REFUSED_ATTRIBUTE))
}

/**
 * Submit guard for forms with `noValidate`: when a date field in the form is invalid it shows the reason at that field
 * and returns true, so the caller must not send anything. An invalid text is never dropped silently (AUT-2574).
 */
export function reportInvalidDateField(form: DateScope | null | undefined): boolean {
  return showAt(dateFields(form).find((field) => !field.validity.valid))
}

/** True while a date text on the page is no date; autosaves wait then. */
export function hasInvalidDateText(scope: DateScope = document): boolean {
  return unreadDateField(scope) !== undefined
}

/**
 * Submit guard for a `noValidate` form that checks date ranges itself: it prevents the default and holds the handler
 * only while a date text is no date or its day is closed for booking.
 */
export function guardDateTextSubmit(
  handler: (event: FormEvent<HTMLFormElement>) => unknown,
): (event: FormEvent<HTMLFormElement>) => void {
  return (event) => {
    event.preventDefault()
    if (!showAt(heldDateField(event.currentTarget))) void handler(event)
  }
}

/**
 * The topmost open dialog that has a date field, else the page. Popovers and the command palette carry the dialog role
 * too and are still open when their action runs, so a dialog without a date field does not count.
 */
function activeDateScope(): DateScope {
  const dialogs = Array.from(document.querySelectorAll('[role="dialog"]')).reverse()
  return dialogs.find((dialog) => dateFields(dialog).length > 0) ?? document
}

/**
 * The same check for a save without a form. It looks at {@link activeDateScope}, shows the reason at the invalid field
 * and returns true, so the caller must not send the previous date (AUT-3256).
 */
export function holdsForInvalidDate(): boolean {
  const scope = activeDateScope()
  return showAt(heldDateField(scope))
}

/** Wraps a save that has no form: it does not run while {@link holdsForInvalidDate}. */
export function guardDateSave<Args extends unknown[]>(save: (...args: Args) => unknown): (...args: Args) => void {
  return (...args) => {
    if (!holdsForInvalidDate()) void save(...args)
  }
}

/**
 * Timer of an autosave: runs `save` after the delay, but waits (checking again after each delay) while a date text on
 * the page is invalid, so no record is saved with the previous date. Returns the cancel function.
 */
export function scheduleWhenDatesValid(save: () => void, delayMs: number, onTimer?: (handle: number | null) => void): () => void {
  const attempt = () => {
    if (hasInvalidDateText()) {
      schedule()
      return
    }
    onTimer?.(null)
    save()
  }
  let handle = 0
  const schedule = () => {
    handle = window.setTimeout(attempt, delayMs)
    onTimer?.(handle)
  }
  schedule()
  return () => window.clearTimeout(handle)
}
