/** Marker of the text input of a DateField; the guards below look for it. */
export const DATE_FIELD_ATTRIBUTE = 'data-date-field'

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

/**
 * Submit guard for forms with `noValidate`: when a date field in the form is invalid it shows the reason at that field
 * and returns true, so the caller must not send anything. An invalid text is never dropped silently (AUT-2574).
 */
export function reportInvalidDateField(form: DateScope | null | undefined): boolean {
  return showAt(dateFields(form).find((field) => !field.validity.valid))
}

/** True while a date text on the page is not a usable date; autosaves wait then. An empty required field does not count. */
export function hasInvalidDateText(scope: DateScope = document): boolean {
  return dateFields(scope).some((field) => field.validity.customError)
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
  return showAt(dateFields(scope).find((field) => field.validity.customError))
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
