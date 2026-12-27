import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  isDayOutOfRange,
  shiftYears,
} from '../../common/utils/date-plausibility.js';
import {
  addCalendarDays,
  calendarDateInTimeZone,
} from './invoice-number.helpers.js';

export const INVOICE_DATE_OUT_OF_RANGE_CODE = 'INVOICE_DATE_OUT_OF_RANGE';
export const INVOICE_DATES_UNCONFIRMED_CODE = 'INVOICE_DATES_UNCONFIRMED';

/** A hand-set due date later than this many days after the issue day needs a confirmation. */
const DUE_CONFIRM_AFTER_DAYS = 180;

/** `yyyy-MM-dd`, or nothing for an empty date. */
type Day = string | null | undefined;

type InvoiceDays = {
  supplyDateFrom?: Day;
  supplyDateTo?: Day;
  dueDate?: Day;
};

const today = () => calendarDateInTimeZone(new Date());

/** AUT-3328: refuses impossible years on the draft and on issue, with the same range as supplier bills. */
export function assertInvoiceDaysInRange(
  days: InvoiceDays,
  now: string = today(),
): void {
  const fields = (
    ['supplyDateFrom', 'supplyDateTo', 'dueDate'] as const
  ).filter((field) => {
    const day = days[field];
    return Boolean(day) && isDayOutOfRange(day as string, now);
  });
  if (fields.length === 0) return;
  throw new BadRequestException({
    code: INVOICE_DATE_OUT_OF_RANGE_CODE,
    field_issues: fields.map((field) => ({
      field,
      code: INVOICE_DATE_OUT_OF_RANGE_CODE,
    })),
    message:
      'Invoice dates must be at most 5 years in the past and 1 year in the future.',
  });
}

/** Possible but unusual: supply in the future or older than 12 months, due more than 180 days ahead. */
function hasUnusualDays(days: InvoiceDays, now: string): boolean {
  const oldest = shiftYears(now, -1);
  const supplyUnusual = [days.supplyDateFrom, days.supplyDateTo].some(
    (day) =>
      Boolean(day) && ((day as string) > now || (day as string) < oldest),
  );
  const dueUnusual =
    Boolean(days.dueDate) &&
    (days.dueDate as string) > addCalendarDays(now, DUE_CONFIRM_AFTER_DAYS);
  return supplyUnusual || dueUnusual;
}

type StoredDates = {
  supply_date_from?: Date | null;
  supply_date_to?: Date | null;
  due_date?: Date | null;
  due_date_manual?: boolean | null;
};

const storedDay = (date: Date | null | undefined) =>
  date?.toISOString().slice(0, 10);

/**
 * Issue check on the stored draft. A due date from the payment terms is not typed by
 * anyone, so only a hand-set one counts.
 */
export function assertInvoiceDatesIssuable(
  draft: StoredDates,
  options: { confirmUnusualDates?: boolean } | undefined,
  now: string = today(),
): void {
  const days = {
    supplyDateFrom: storedDay(draft.supply_date_from),
    supplyDateTo: storedDay(draft.supply_date_to),
    dueDate: draft.due_date_manual ? storedDay(draft.due_date) : null,
  };
  assertInvoiceDaysInRange(days, now);
  if (options?.confirmUnusualDates !== true && hasUnusualDays(days, now)) {
    throw new ConflictException({
      code: INVOICE_DATES_UNCONFIRMED_CODE,
      message:
        'The invoice has unusual dates. Confirm them with confirmUnusualDates.',
    });
  }
}
