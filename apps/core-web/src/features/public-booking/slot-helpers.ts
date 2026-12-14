import type { PublicBookingSlot } from "@/api/public-online-booking";
import {
  formatDateLabel,
  formatLocalDateInZone,
  formatTimeInZone,
} from "@/lib/format";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
/** The slots endpoint allows at most 8 days per call; a page is 7. */
export const SLOT_PAGE_DAYS = 7;

export type SlotWindow = {
  from: string;
  to: string;
  hasPrevious: boolean;
  hasNext: boolean;
};

/**
 * The window of one page of slots: pages of 7 days from the earliest bookable instant, cut off at the booking
 * horizon. `now` is passed in so the helper has no clock of its own.
 */
export function slotWindow(
  now: Date,
  minLeadHours: number,
  maxDaysAhead: number,
  page: number,
): SlotWindow {
  const earliest = now.getTime() + minLeadHours * HOUR_MS;
  const horizon = now.getTime() + maxDaysAhead * DAY_MS;
  const from = earliest + page * SLOT_PAGE_DAYS * DAY_MS;
  const to = Math.min(from + SLOT_PAGE_DAYS * DAY_MS, horizon);
  return {
    from: new Date(from).toISOString(),
    to: new Date(Math.max(to, from)).toISOString(),
    hasPrevious: page > 0,
    hasNext: from + SLOT_PAGE_DAYS * DAY_MS < horizon,
  };
}

export type SlotDay = {
  key: string;
  label: string;
  slots: Array<{ startAt: string; label: string }>;
};

/** Groups slots by calendar day in the site's time zone, with the labels the page shows. */
export function groupSlotsByDay(
  slots: PublicBookingSlot[],
  timezone: string,
): SlotDay[] {
  const days = new Map<string, SlotDay>();
  for (const slot of slots) {
    const key = formatLocalDateInZone(new Date(slot.startAt), timezone);
    const day = days.get(key) ?? {
      key,
      label: formatDateLabel(key, timezone),
      slots: [],
    };
    day.slots.push({
      startAt: slot.startAt,
      label: formatTimeInZone(slot.startAt, timezone) ?? "",
    });
    days.set(key, day);
  }
  return [...days.values()];
}

/** "Mon, 14 Dec 2026, 09:00" for a chosen slot. */
export function formatSlotStart(startAt: string, timezone: string): string {
  const key = formatLocalDateInZone(new Date(startAt), timezone);
  return `${formatDateLabel(key, timezone)}, ${formatTimeInZone(startAt, timezone) ?? ""}`;
}
