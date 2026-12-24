import type { AttendanceEmployeeHints } from '@/api/hr-attendance-rules'

/**
 * What the limits say about the break of one person's day: unset while they do not cover it (loading, failed or no
 * data), so the server's fixed rule stays visible.
 */
export function configuredBreakHint({ data, error }: { data?: readonly AttendanceEmployeeHints[]; error: unknown }, day: string): boolean | undefined {
  if (error || !data?.length) return undefined
  return data.some((row) => row.hints.some((hint) => hint.kind === 'BREAK' && hint.day === day))
}
