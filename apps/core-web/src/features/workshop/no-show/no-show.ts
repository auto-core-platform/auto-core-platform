/** A planned appointment counts as missed this long after its start (AUT-3766, product decision 2026-12-20). */
export const NO_SHOW_AFTER_MS = 30 * 60_000

type Appointment = { status: string; scheduledStartAt?: string | null }

/** Planned (not accepted) and the start is at least 30 minutes ago: the customer did not come. */
export function isNoShow({ status, scheduledStartAt }: Appointment, nowMs: number): boolean {
  if (status !== 'SCHEDULED' || !scheduledStartAt) return false
  return nowMs - Date.parse(scheduledStartAt) >= NO_SHOW_AFTER_MS
}
