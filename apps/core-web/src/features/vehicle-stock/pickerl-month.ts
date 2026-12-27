/** AUT-3604: the §57a sticker month, typed as MM/JJJJ and sent as YYYY-MM. */

/** YYYY-MM for a readable month (`5/2027`, `05.2027`), null for an empty or unreadable one. */
export function parsePickerlInput(text: string): string | null {
  const match = /^(0?[1-9]|1[0-2])\s*[/.-]\s*(20\d{2})$/.exec(text.trim())
  return match ? `${match[2]}-${match[1].padStart(2, '0')}` : null
}

export function isInvalidPickerlInput(text: string | undefined): boolean {
  return Boolean(text?.trim()) && parsePickerlInput(text ?? '') === null
}

export function formatPickerlMonth(month: string | null | undefined): string {
  if (!month) return ''
  const [year, mm] = month.split('-')
  return `${mm}/${year}`
}

export type PickerlDue = { due_month?: string | null; status: string }

export type VehiclePickerl =
  | { state: 'unknown' }
  | { state: 'valid' | 'expired'; month: string }

/** The §57a sticker as the server computes it from the vehicle record; `OVERDUE` = tolerance over. */
export function vehiclePickerl(due: PickerlDue): VehiclePickerl {
  if (!due.due_month || due.status === 'UNKNOWN') return { state: 'unknown' }
  return { state: due.status === 'OVERDUE' ? 'expired' : 'valid', month: formatPickerlMonth(due.due_month) }
}
