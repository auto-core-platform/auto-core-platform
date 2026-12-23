import { expect, type APIRequestContext, type Page } from '@playwright/test'

/**
 * The Monday at least a week ahead, derived from the clock: the first day of that capacity week, shown by default. A
 * week that runs into the next year is skipped, because the holiday hint would then still name the other year.
 */
export function nextMonday() {
  const day = new Date(Date.now() + 7 * 86_400_000)
  day.setUTCDate(day.getUTCDate() + ((1 - day.getUTCDay() + 7) % 7))
  if (new Date(day.getTime() + 6 * 86_400_000).getUTCFullYear() !== day.getUTCFullYear()) day.setUTCDate(day.getUTCDate() + 7)
  return day.toISOString().slice(0, 10)
}

/** "2 von 3 Mechanikern · 17 h verfügbar" of the first shown day; null while nothing is shown. */
export async function firstDayStaffing(page: Page) {
  const text = await page.getByTestId('capacity-day-staffing').first().textContent()
  const match = /(\d+) von (\d+) Mechaniker.*?· ([\d,]+) h/.exec(text ?? '')
  return match ? { present: Number(match[1]), count: Number(match[2]), hours: match[3] } : null
}

type OpeningHour = {
  weekday: number
  isClosed: boolean
  openTime: string
  closeTime: string
  breakStart?: string | null
  breakEnd?: string | null
}

/** The current workshop settings, reduced to the fields the PUT accepts (a null break is left out). */
export async function readSettings(api: APIRequestContext, headers: Record<string, string>) {
  const response = await api.get('/api/workshop/settings', { headers })
  expect(response.ok(), await response.text()).toBeTruthy()
  const current = (await response.json()) as {
    timezone: string
    slotMinutes: number
    holidayCountryIso: string
    holidaySubdivisionCode: string | null
    openingHours: OpeningHour[]
  }
  return {
    timezone: current.timezone,
    slotMinutes: current.slotMinutes,
    holidayCountryIso: current.holidayCountryIso,
    holidaySubdivisionCode: current.holidaySubdivisionCode ?? null,
    openingHours: current.openingHours.map(({ weekday, isClosed, openTime, closeTime, breakStart, breakEnd }) => ({
      weekday,
      isClosed,
      openTime,
      closeTime,
      ...(breakStart && breakEnd ? { breakStart, breakEnd } : {}),
    })),
  }
}

type ScheduleDay = { weekday: number; isWorking: boolean; startTime: string | null; endTime: string | null; breakMinutes: number }

/** Shortens the Monday of the employee's current work schedule version to 08:00-12:00. */
export async function shortenMonday(api: APIRequestContext, headers: Record<string, string>, employeeId: string) {
  const url = `/api/hr/employees/${employeeId}/work-schedule`
  const read = await api.get(url, { headers })
  expect(read.ok(), await read.text()).toBeTruthy()
  const { current } = (await read.json()) as { current: { id: string; days: ScheduleDay[] } }
  const days = current.days.map(({ weekday, isWorking, startTime, endTime, breakMinutes }) =>
    weekday === 1
      ? { weekday, isWorking: true, startTime: '08:00', endTime: '12:00', breakMinutes: 0 }
      : { weekday, isWorking, startTime, endTime, breakMinutes },
  )
  const updated = await api.patch(`${url}/${current.id}`, { headers, data: { days } })
  expect(updated.ok(), await updated.text()).toBeTruthy()
}
