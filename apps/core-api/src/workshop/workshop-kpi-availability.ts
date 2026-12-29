import {
  attendanceForDay,
  type KpiAttendanceIndex,
} from './workshop-kpi-attendance.js';
import {
  availableMinutesOnDate,
  leaveMinutesByEmployeeDate,
  resolveSchedule,
  type AsOf,
  type ScheduleRecord,
} from './workshop-kpi-schedule.js';
import { targetDatesFor } from './workshop-kpi-target-dates.js';

type AvailabilityAccumulator = {
  availableMinutes: number;
  attendedMinutes: number;
  missingAttendanceDays: number;
};

/** The report rows the scheduled time is booked on. */
export type AvailabilityTarget = {
  siteId: string;
  reportMechanicIds: Set<string>;
  /** Productive share (0-100) of an employee on a day. */
  percentOn: (employeeId: string, date: string) => number;
  accumulatorFor: (
    employeeId: string,
    date: string,
  ) => AvailabilityAccumulator | undefined;
  /** An employee has scheduled time on a day. */
  onAvailable?: (employeeId: string, date: string) => void;
};

type AvailabilityData = {
  employees: ReadonlyArray<{ id: string; name: string; is_active: boolean }>;
  schedules: ScheduleRecord[];
  leaveRequests: Parameters<typeof leaveMinutesByEmployeeDate>[0];
  holidays: Parameters<typeof availableMinutesOnDate>[4];
};

type AvailabilityContext = {
  target: AvailabilityTarget;
  data: AvailabilityData;
  leaveAllocations: Map<string, number>;
  attendance: KpiAttendanceIndex | null;
  asOf: AsOf;
};

function addAttendance(
  accumulator: AvailabilityAccumulator,
  attendance: KpiAttendanceIndex | null,
  employeeId: string,
  date: string,
  availableMinutes: number,
  leaveMinutes: number | undefined,
): void {
  if (!attendance) return;
  const day = attendanceForDay(
    attendance,
    employeeId,
    date,
    availableMinutes,
    leaveMinutes,
  );
  accumulator.attendedMinutes += day.attendedMinutes;
  accumulator.missingAttendanceDays += day.missing ? 1 : 0;
}

/** One employee day at the report site; true when a productive day has no site in the schedule. */
function addAvailableDay(
  context: AvailabilityContext,
  employee: { id: string; name: string },
  date: string,
): boolean {
  const { target, data, asOf } = context;
  const percent = target.percentOn(employee.id, date);
  if (percent === 0) return false;
  const schedule = resolveSchedule(data.schedules, employee.id, date);
  if (!schedule?.site_id) return true;
  if (schedule.site_id !== target.siteId) return false;
  target.reportMechanicIds.add(employee.id);
  const leaveMinutes = context.leaveAllocations.get(
    `${employee.id}:${target.siteId}:${date}`,
  );
  const scheduledMinutes = availableMinutesOnDate(
    employee.name,
    schedule,
    date,
    leaveMinutes,
    data.holidays,
    asOf,
  );
  const accumulator = target.accumulatorFor(employee.id, date);
  if (!accumulator) return false;
  if (scheduledMinutes > 0) target.onAvailable?.(employee.id, date);
  accumulator.availableMinutes += Math.round(
    (scheduledMinutes * percent) / 100,
  );
  addAttendance(
    accumulator,
    context.attendance,
    employee.id,
    date,
    scheduledMinutes,
    leaveMinutes,
  );
  return false;
}

/** Adds the productive share of scheduled time at the site; returns productive employees without a site on some day. */
export function addAvailableMinutes(
  target: AvailabilityTarget,
  data: AvailabilityData,
  dates: string[],
  attendance: KpiAttendanceIndex | null,
  lastClockedDates: ReadonlyMap<string, string>,
  asOf: AsOf,
): Set<string> {
  const context: AvailabilityContext = {
    target,
    data,
    leaveAllocations: leaveMinutesByEmployeeDate(
      data.leaveRequests,
      data.schedules,
    ),
    attendance,
    asOf,
  };
  const employeesMissingSite = new Set<string>();
  for (const employee of data.employees) {
    // Inactive mechanics keep target hours only up to their last clocked day, so target and booked hours cover the same days.
    const lastClocked = lastClockedDates.get(employee.id);
    for (const date of targetDatesFor(employee, dates, lastClocked)) {
      if (addAvailableDay(context, employee, date)) {
        employeesMissingSite.add(employee.id);
      }
    }
  }
  return employeesMissingSite;
}
