// Shared mocks for the leave allowance e2e specs (AUT-1394, AUT-2282).
export const EMPLOYEE_ID = '22222222-2222-4222-8222-222222222222'
export const AVG_MINUTES = 515
export const OLD_DAYS = 23
export const OLD_MINUTES = OLD_DAYS * AVG_MINUTES
export const employee = {
  id: EMPLOYEE_ID,
  name: 'Test Tage',
  role: 'MECHANIC',
  sortOrder: 0,
  isActive: true,
  hiredOn: null,
  annualLeaveMinutes: OLD_MINUTES,
  carryoverMinutes: 0,
  leaveBalanceYear: 2026,
  remainingLeaveMinutes: OLD_MINUTES,
  entitledLeaveMinutes: OLD_MINUTES,
  leaveEntitlementMonths: 12,
  averageWorkdayMinutes: AVG_MINUTES,
}

const workday = (weekday: number, isWorking: boolean) => ({
  weekday,
  isWorking,
  startTime: isWorking ? '08:00' : null,
  endTime: isWorking ? '17:35' : null,
  breakMinutes: isWorking ? 60 : 0,
})
export const schedule = {
  current: {
    id: 'sched-1',
    effectiveFrom: '2026-01-01',
    siteId: null,
    days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => workday(weekday, weekday <= 5)),
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  history: [],
}

// AUT-3041: 5 x 8.5 h became 5 x 4 h with leave booked before the switch, which stays in the entitled minutes.
export const HALF_DAY_MINUTES = 240
export const convertedEmployee = {
  ...employee,
  annualLeaveMinutes: 5647,
  averageWorkdayMinutes: HALF_DAY_MINUTES,
}
export const halfDaySchedule = {
  current: {
    ...schedule.current,
    days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ ...workday(weekday, weekday <= 5), endTime: weekday <= 5 ? '12:00' : null, breakMinutes: 0 })),
  },
  history: [],
}

// AUT-2282: hire date ahead, so no current schedule; the server list reports the earliest future version's average.
export const FUTURE_AVG_MINUTES = 462
export const FUTURE_OLD_DAYS = 24
export const futureHireEmployee = {
  ...employee,
  hiredOn: '2027-01-04',
  annualLeaveMinutes: FUTURE_OLD_DAYS * FUTURE_AVG_MINUTES,
  remainingLeaveMinutes: FUTURE_OLD_DAYS * FUTURE_AVG_MINUTES,
  entitledLeaveMinutes: 0,
  leaveEntitlementMonths: 0,
  averageWorkdayMinutes: FUTURE_AVG_MINUTES,
}
export const futureSchedule = {
  current: null,
  history: [
    {
      ...schedule.current,
      id: 'sched-future',
      effectiveFrom: '2027-01-04',
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ ...workday(weekday, weekday <= 5), endTime: weekday <= 5 ? '15:42' : null, breakMinutes: 0 })),
    },
  ],
}
