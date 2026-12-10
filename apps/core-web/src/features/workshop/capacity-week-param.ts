import { useSearchParams } from 'react-router-dom'
import { startOfWeekMonday } from '@/lib/format'

const WEEK_PARAM = 'week'
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** Reads `?week=YYYY-MM-DD` and snaps it to that week's Monday; invalid values fall back to the current week. */
export function readWeekParam(raw: string | null): string | undefined {
  if (!raw || !ISO_DATE.test(raw)) return undefined
  const [year, month, day] = raw.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  const isRealDate = date.toISOString().slice(0, 10) === raw
  return isRealDate ? startOfWeekMonday(raw) : undefined
}

/** The capacity week anchor lives in the URL so reload, back and shared links keep it. */
export function useCapacityWeekParam(): [string | undefined, (next: string | undefined) => void] {
  const [searchParams, setSearchParams] = useSearchParams()
  const anchorWeek = readWeekParam(searchParams.get(WEEK_PARAM))
  const setAnchorWeek = (next: string | undefined) => {
    setSearchParams(
      (current) => {
        const params = new URLSearchParams(current)
        if (next) params.set(WEEK_PARAM, next)
        else params.delete(WEEK_PARAM)
        return params
      },
      { replace: true },
    )
  }
  return [anchorWeek, setAnchorWeek]
}
