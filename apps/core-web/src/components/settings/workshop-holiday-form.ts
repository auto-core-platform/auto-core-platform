import { getErrorCode } from "@/lib/error-utils";
import { formatLocalDateInZone } from "@/lib/format";

const HOLIDAY_DATE_TAKEN = "WORKSHOP_HOLIDAY_DATE_TAKEN";

/** True when the server refused the save because another holiday already sits on that day. */
export function isHolidayDateTaken(error: unknown): boolean {
  return getErrorCode(error) === HOLIDAY_DATE_TAKEN;
}

/** A one-off holiday before today is most likely a typo in the year; a yearly one repeats and is fine. */
export function needsPastDateConfirmation(
  observedOn: string,
  repeatsAnnually: boolean,
  timeZone: string,
  now: Date = new Date(),
): boolean {
  return (
    !repeatsAnnually &&
    observedOn !== "" &&
    observedOn < formatLocalDateInZone(now, timeZone)
  );
}

export type HolidayFieldErrors = { name?: string; observedOn?: string }

/** Inline errors for the empty required fields of the holiday form; `{}` when both are filled. */
export function holidayRequiredErrors(
  form: { name: string; observedOn: string },
  messages: { name: string; observedOn: string },
): HolidayFieldErrors {
  return {
    ...(form.name.trim() ? {} : { name: messages.name }),
    ...(form.observedOn ? {} : { observedOn: messages.observedOn }),
  }
}
