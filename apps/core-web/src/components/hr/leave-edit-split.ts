export type LeaveRangePart = { startOn: string; endOn: string }

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** One part per calendar year (a booking never spans two years); a range within one year stays whole. */
export function splitLeaveRangeByYear(startOn: string, endOn: string): LeaveRangePart[] {
  if (!ISO_DATE.test(startOn) || !ISO_DATE.test(endOn) || endOn < startOn) return [{ startOn, endOn }]
  const startYear = Number(startOn.slice(0, 4))
  const endYear = Number(endOn.slice(0, 4))
  const parts: LeaveRangePart[] = []
  for (let year = startYear; year <= endYear; year += 1) {
    parts.push({
      startOn: year === startYear ? startOn : `${year}-01-01`,
      endOn: year === endYear ? endOn : `${year}-12-31`,
    })
  }
  return parts
}
