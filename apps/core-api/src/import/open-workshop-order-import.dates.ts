import { BadRequestException } from '@nestjs/common';
import { assertScheduleWindowPlausible } from '../workshop/workshop-schedule-instant.js';
import type { ImportRowIssue } from './import.types.js';
import {
  OPEN_ORDER_ISSUES,
  type OpenOrderRow,
} from './open-workshop-order-import.types.js';

const DEFAULT_DURATION_MS = 60 * 60_000;

type PlannedDates = {
  start: string | null;
  end: string | null;
  errors: ImportRowIssue[];
  warnings: ImportRowIssue[];
};

/** The code ACP refuses this window with, or null when the planner would accept it. */
function windowErrorCode(start: Date, end: Date): string | null {
  try {
    assertScheduleWindowPlausible(start, end);
    return null;
  } catch (error) {
    if (!(error instanceof BadRequestException)) throw error;
    return (error.getResponse() as { code: string }).code;
  }
}

/**
 * Start and end as ACP stores them. A missing end becomes one hour after the start. A window the planner refuses
 * is an error for an appointment; for a job already in the workshop the old dates are dropped with a warning.
 */
export function planOrderDates(row: OpenOrderRow): PlannedDates {
  const { planned_start_at: start, planned_end_at: suppliedEnd } = row;
  const dates: PlannedDates = { start, end: null, errors: [], warnings: [] };
  if (start === null) return dates;
  const end = suppliedEnd
    ? new Date(suppliedEnd)
    : new Date(Date.parse(start) + DEFAULT_DURATION_MS);
  const refusal = windowErrorCode(new Date(start), end);
  if (refusal && row.kind !== 'SCHEDULED') {
    dates.start = null;
    dates.warnings.push({
      code: OPEN_ORDER_ISSUES.DATES_DROPPED,
      message: 'The planned dates are outside the planner range; not kept',
      field: 'planned_start_at',
    });
    return dates;
  }
  dates.end = end.toISOString();
  if (refusal) {
    dates.errors.push({
      code: refusal,
      message: 'The planner does not accept this appointment',
      field: 'planned_start_at',
    });
  } else if (!suppliedEnd) {
    dates.warnings.push({
      code: OPEN_ORDER_ISSUES.END_ESTIMATED,
      message: 'No planned end; one hour after the start is used',
      field: 'planned_end_at',
    });
  }
  return dates;
}
