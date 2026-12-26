import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { useAccess } from "@/access/use-access";
import {
  useApplyLeaveCarryover,
  type LeaveYearEnd,
  type LeaveYearEndEmployee,
} from "@/api/hr-leave-year-end";
import { Badge } from "@/components/ui/badge";
import {
  DisabledReason,
  disabledReasonDescribedBy,
} from "@/components/ui/disabled-reason";
import { Input } from "@/components/ui/input";
import { createHrLeaveCarryoverAction } from "@/features/actions/hr-leave-year-end-actions";
import { RegistryActionButton } from "@/features/actions/RegistryActionButton";
import { getErrorMessage } from "@/lib/error-utils";
import { carryoverItems, formatDays, suggestedDays } from "./leave-year-end";

const REASON_ID = "leave-carryover-reason";

function CarryoverRow({
  person,
  fromYear,
  value,
  onChange,
}: {
  person: LeaveYearEndEmployee;
  fromYear: number;
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation("hr");
  const negative = person.restMinutes < 0;
  return (
    <li
      className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3"
      data-testid={`carryover-row-${person.employeeId}`}
    >
      <div className="min-w-0">
        <p className="font-medium">{person.name}</p>
        <p className="text-sm text-muted-foreground">
          {t("leave.yearEnd.rest", {
            year: fromYear,
            days: formatDays(person.restMinutes, person.averageWorkdayMinutes),
          })}
        </p>
        {person.status === "MANUAL" ? (
          <p className="text-sm text-muted-foreground">
            {t("leave.yearEnd.proposal", {
              days: formatDays(
                person.proposedMinutes,
                person.averageWorkdayMinutes,
              ),
            })}
          </p>
        ) : null}
      </div>
      <div className="flex items-center gap-2">
        {person.status === "DONE" ? (
          <Badge variant="secondary">{t("leave.yearEnd.done")}</Badge>
        ) : null}
        {person.status === "OUTDATED" ? (
          <Badge variant="destructive">{t("leave.yearEnd.outdated")}</Badge>
        ) : null}
        {person.status === "MANUAL" ? (
          <Badge variant="outline">{t("leave.yearEnd.manual")}</Badge>
        ) : null}
        {person.status === "NONE" && negative ? (
          <Badge variant="outline">{t("leave.yearEnd.negative")}</Badge>
        ) : (
          <Input
            className="h-11 w-24"
            inputMode="decimal"
            aria-label={t("leave.yearEnd.daysAria", { name: person.name })}
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
        )}
      </div>
    </li>
  );
}

export function LeaveYearEndCarryover({ data }: { data: LeaveYearEnd }) {
  const { t } = useTranslation("hr");
  const access = useAccess();
  const [edits, setEdits] = useState<Record<string, string>>({});
  const carryover = useApplyLeaveCarryover();
  const people = data.employees.filter(
    (person) => person.status !== "NONE" || person.restMinutes < 0,
  );
  const items = carryoverItems(people, edits);
  const reason =
    items === null
      ? t("leave.yearEnd.invalid")
      : items.length === 0
        ? t("leave.yearEnd.nothing")
        : null;

  const apply = () => {
    if (!items?.length) return;
    carryover.mutate(
      { fromYear: data.fromYear, items },
      {
        onSuccess: () => {
          setEdits({});
          toast.success(t("leave.yearEnd.applied"));
        },
        onError: (error) =>
          toast.error(getErrorMessage(error, t("leave.yearEnd.failed"))),
      },
    );
  };

  return (
    <section className="space-y-3" aria-labelledby="leave-carryover-heading">
      <h3 id="leave-carryover-heading" className="font-semibold">
        {t("leave.yearEnd.carryover", { from: data.fromYear, to: data.toYear })}
      </h3>
      {people.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("leave.yearEnd.empty", { year: data.fromYear })}
        </p>
      ) : (
        <ul className="space-y-2">
          {people.map((person) => (
            <CarryoverRow
              key={person.employeeId}
              person={person}
              fromYear={data.fromYear}
              value={edits[person.employeeId] ?? suggestedDays(person)}
              onChange={(value) =>
                setEdits((current) => ({
                  ...current,
                  [person.employeeId]: value,
                }))
              }
            />
          ))}
        </ul>
      )}
      <RegistryActionButton
        action={createHrLeaveCarryoverAction(t)}
        record={{ id: "carryover", ready: Boolean(items?.length) }}
        runContext={{ onCarryover: apply }}
        access={access}
        variant="default"
        className="min-h-11"
        loading={carryover.isPending}
        aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
      />
      <DisabledReason id={REASON_ID} reason={reason} />
    </section>
  );
}
