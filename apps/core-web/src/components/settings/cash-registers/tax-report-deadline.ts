import type { TseTaxReport } from '@/api/cash-registers'

/** § 146a (4) AO: one month after purchase or end of use. A shorter month ends on its last day. */
export function reportDeadline(iso: string): string {
  const [year, month, day] = iso.slice(0, 10).split('-').map(Number)
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return new Date(Date.UTC(year, month, Math.min(day, lastDay))).toISOString().slice(0, 10)
}

/** The next deadline that has not passed; ACP cannot know whether the report was already sent. */
export function openDeadline(report: TseTaxReport, today: string): string | null {
  const open = [...report.units, ...report.registers]
    .flatMap((entry) => [entry.acquiredAt, entry.endedAt])
    .filter((date): date is string => Boolean(date))
    .map(reportDeadline)
    .filter((deadline) => deadline >= today)
    .sort()
  return open[0] ?? null
}
