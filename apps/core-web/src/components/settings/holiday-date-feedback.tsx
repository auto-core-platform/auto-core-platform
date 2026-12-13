import * as React from "react";
import { useTranslation } from "react-i18next";

/** State of the messages under the holiday date: a taken day (server) and a past day (asks once). */
export function useHolidayDateFeedback() {
  const [dateError, setDateError] = React.useState<string | null>(null);
  const [pastWarning, setPastWarning] = React.useState(false);
  const reset = React.useCallback(() => {
    setDateError(null);
    setPastWarning(false);
  }, []);
  const showDateTaken = React.useCallback((message: string) => {
    setPastWarning(false);
    setDateError(message);
  }, []);
  const askPastConfirmation = React.useCallback(() => setPastWarning(true), []);
  return { dateError, pastWarning, reset, showDateTaken, askPastConfirmation };
}

export function holidayDateInvalidProps(dateError: string | null) {
  return dateError
    ? {
        "aria-invalid": true as const,
        "aria-describedby": "holiday-date-error",
      }
    : {};
}

export function HolidayDateFeedback({
  dateError,
  pastWarning,
}: {
  dateError: string | null;
  pastWarning: boolean;
}) {
  const { t } = useTranslation("settings");
  return (
    <>
      {dateError ? (
        <p
          id="holiday-date-error"
          role="alert"
          className="text-sm text-destructive"
        >
          {dateError}
        </p>
      ) : null}
      {pastWarning ? (
        <p id="holiday-date-past" role="alert" className="text-sm text-warning">
          {t("workshopHours.holidayDialog.pastWarning")}
        </p>
      ) : null}
    </>
  );
}
