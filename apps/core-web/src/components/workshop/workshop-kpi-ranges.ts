const isoDate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

/**
 * Completed days only: current month up to yesterday, previous month up to the same day number, so a day that has
 * just begun never dilutes the ratios (AUT-2338). On the 1st nothing is complete yet: today (prorated by the API).
 */
export function kpiComparisonRanges(now: Date) {
  const lastCompleted = Math.max(1, now.getDate() - 1)
  const prevLastDay = new Date(now.getFullYear(), now.getMonth(), 0).getDate()
  const prevDay = Math.min(lastCompleted, prevLastDay)
  return {
    day: prevDay,
    throughYesterday: now.getDate() > 1,
    asOf: isoDate(new Date(now.getFullYear(), now.getMonth(), lastCompleted)),
    current: {
      from: isoDate(new Date(now.getFullYear(), now.getMonth(), 1)),
      to: isoDate(new Date(now.getFullYear(), now.getMonth(), lastCompleted)),
    },
    previous: {
      from: isoDate(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
      to: isoDate(new Date(now.getFullYear(), now.getMonth() - 1, prevDay)),
    },
  }
}
