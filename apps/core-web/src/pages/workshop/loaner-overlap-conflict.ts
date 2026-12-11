import { getErrorBody } from '@/lib/error-utils'

export type OverlapConflict = { customerLabel: string; plannedFrom: string; plannedTo: string }

/** The overlapping booking an API 409 names, or null for any other error. */
export function readOverlapConflict(error: unknown): OverlapConflict | null {
  const conflict = getErrorBody(error)?.conflict as Partial<OverlapConflict> | undefined
  if (!conflict?.plannedFrom || !conflict.plannedTo) return null
  return { customerLabel: conflict.customerLabel ?? '', plannedFrom: conflict.plannedFrom, plannedTo: conflict.plannedTo }
}
