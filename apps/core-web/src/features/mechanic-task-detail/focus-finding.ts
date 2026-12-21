import { FINDING_NOTES_ID } from './constants'

/** Scrolls the finding notes into view and focuses them; false while the field is not on the page. */
export function focusFindingNotes(): boolean {
  const el = document.getElementById(FINDING_NOTES_ID)
  if (!el) return false
  el.scrollIntoView({ block: 'center' })
  el.focus()
  return true
}
