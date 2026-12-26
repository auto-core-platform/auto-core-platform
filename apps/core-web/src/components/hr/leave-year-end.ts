import type {
  ApplyLeaveCarryoverPayload,
  LeaveYearEndEmployee,
} from "@/api/hr-leave-year-end";
import { formatNumber } from "@/lib/format";
import { approxLeaveDays } from "@/lib/hr-leave-minutes";

type Person = Pick<
  LeaveYearEndEmployee,
  | "employeeId"
  | "status"
  | "proposedMinutes"
  | "carryoverMinutes"
  | "averageWorkdayMinutes"
>;

export function daysValue(minutes: number, avgMinutes: number): number {
  return approxLeaveDays(minutes, avgMinutes) ?? 0;
}

export function formatDays(minutes: number, avgMinutes: number): string {
  return formatNumber(daysValue(minutes, avgMinutes), {
    maximumFractionDigits: 2,
  });
}

/** What the input shows before an edit: what would be carried, or what is stored already. Both net of strikes. */
export function suggestedDays(person: Person): string {
  const stored = person.status === "DONE" || person.status === "MANUAL";
  const minutes = stored ? person.carryoverMinutes : person.proposedMinutes;
  return formatDays(minutes, person.averageWorkdayMinutes);
}

function parseDays(value: string): number | null {
  const days = Number(value.trim().replace(",", "."));
  return value.trim() !== "" && Number.isFinite(days) && days >= 0
    ? days
    : null;
}

/**
 * The people one click carries over: everyone open or outdated, plus every changed value. A hand-entered value is
 * only replaced when changed. Unchanged values are sent without minutes, so the server takes the exact rest. Returns null while a changed value is no number.
 */
export function carryoverItems(
  people: Person[],
  edits: Record<string, string>,
): ApplyLeaveCarryoverPayload["items"] | null {
  const items: ApplyLeaveCarryoverPayload["items"] = [];
  for (const person of people) {
    const edit = edits[person.employeeId];
    if (edit !== undefined && edit !== suggestedDays(person)) {
      const days = parseDays(edit);
      if (days === null) return null;
      items.push({
        employeeId: person.employeeId,
        minutes: Math.round(days * person.averageWorkdayMinutes),
      });
    } else if (person.status === "OPEN" || person.status === "OUTDATED") {
      items.push({ employeeId: person.employeeId });
    }
  }
  return items;
}
