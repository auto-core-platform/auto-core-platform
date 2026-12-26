import { LeaveRequestStatus, LeaveType, type Prisma } from '@prisma/client';
import { formatUtcDateOnly, toUtcDateOnly } from './hr-leave.helpers.js';

const DAY_MS = 86_400_000;

function shiftDay(isoDate: string, days: number): string {
  return formatUtcDateOnly(
    new Date(toUtcDateOnly(isoDate).getTime() + days * DAY_MS),
  );
}

/** What is left of a vacation around the sick days: the days before and the days after. */
export function vacationRemainders(
  vacation: { startOn: string; endOn: string },
  sick: { startOn: string; endOn: string },
): Array<{ startOn: string; endOn: string }> {
  const parts: Array<{ startOn: string; endOn: string }> = [];
  if (vacation.startOn < sick.startOn) {
    parts.push({
      startOn: vacation.startOn,
      endOn: shiftDay(sick.startOn, -1),
    });
  }
  if (vacation.endOn > sick.endOn) {
    parts.push({ startOn: shiftDay(sick.endOn, 1), endOn: vacation.endOn });
  }
  return parts;
}

type Range = { start_on: Date; end_on: Date };

function contains(outer: Range, inner: Range): boolean {
  return outer.start_on <= inner.start_on && inner.end_on <= outer.end_on;
}

/**
 * Sick leave that was not credited lies inside its vacation. Editing one of the two must not report the other
 * as an overlap.
 */
export function sickInsideVacationFilter(
  existing: Range & { leave_type: LeaveType },
): Prisma.LeaveRequestWhereInput | undefined {
  if (existing.leave_type === LeaveType.VACATION) {
    return {
      NOT: {
        leave_type: LeaveType.SICK,
        start_on: { gte: existing.start_on },
        end_on: { lte: existing.end_on },
      },
    };
  }
  if (existing.leave_type === LeaveType.SICK) {
    return {
      NOT: {
        leave_type: LeaveType.VACATION,
        start_on: { lte: existing.start_on },
        end_on: { gte: existing.end_on },
      },
    };
  }
  return undefined;
}

type UndoRow = Range & {
  employee_id: string;
  leave_type: LeaveType;
  status: LeaveRequestStatus;
};

/**
 * An interruption can only be undone while its rows are as it left them: sick leave and vacation parts booked,
 * the split vacations cancelled, all of one employee, and every part inside a split vacation.
 */
export function isUndoable(rows: {
  sick: UndoRow[];
  replaced: UndoRow[];
  created: UndoRow[];
  expected: { sick: number; replaced: number; created: number };
}): boolean {
  const { sick, replaced, created, expected } = rows;
  if (
    sick.length !== expected.sick ||
    replaced.length !== expected.replaced ||
    created.length !== expected.created
  ) {
    return false;
  }
  const employeeId = sick[0]?.employee_id;
  const is = (row: UndoRow, type: LeaveType, status: LeaveRequestStatus) =>
    row.employee_id === employeeId &&
    row.leave_type === type &&
    row.status === status;
  return (
    sick.every((row) => is(row, LeaveType.SICK, LeaveRequestStatus.BOOKED)) &&
    replaced.every((row) =>
      is(row, LeaveType.VACATION, LeaveRequestStatus.CANCELLED),
    ) &&
    created.every(
      (row) =>
        is(row, LeaveType.VACATION, LeaveRequestStatus.BOOKED) &&
        replaced.some((vacation) => contains(vacation, row)),
    ) &&
    replaced.every((vacation) =>
      sick.some(
        (row) =>
          row.start_on <= vacation.end_on && row.end_on >= vacation.start_on,
      ),
    )
  );
}
