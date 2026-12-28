import type { PlannerSlotsTimeOfDay } from './dto/workshop-planner-slots.dto.js';
import type { WorkshopSlotCandidate } from './workshop-planner.slots.js';
import {
  addIsoDays,
  formatLocalDate,
  isoWeekdayFromUtcDate,
  parseLocalDate,
  zonedWallClockToUtc,
} from './workshop-planner.time.js';

const AFTERNOON_START_HOUR = 12;

export type SlotPreference = {
  timeOfDay?: PlannerSlotsTimeOfDay;
  /** "3,5": 1 = Monday to 7 = Sunday. */
  weekdays?: string;
  /** Spreads the answer over several days; a day is not capped without it. */
  maxPerDay?: number;
};

export function matchesPreference(
  startAt: Date,
  timeZone: string,
  { timeOfDay, weekdays }: SlotPreference,
): boolean {
  const { year, month, day } = parseLocalDate(
    formatLocalDate(startAt, timeZone),
  );
  const weekday = isoWeekdayFromUtcDate(year, month, day);
  if (weekdays && !weekdays.split(',').includes(String(weekday))) {
    return false;
  }
  const noon = zonedWallClockToUtc(
    timeZone,
    year,
    month,
    day,
    AFTERNOON_START_HOUR,
    0,
  );
  const isMorning = startAt < noon;
  return !timeOfDay || isMorning === (timeOfDay === 'morning');
}

/**
 * Picks the proposals for a phone call: matching slots sorted by start, each one starting after the previous
 * proposal ends, so the list offers distinct choices (08:00, 11:00, next day).
 */
export function pickSlotProposals(
  slots: WorkshopSlotCandidate[],
  timeZone: string,
  preference: SlotPreference = {},
): WorkshopSlotCandidate[] {
  // Stable: at the same start the engine's bay preference order stays (AUT-3842).
  const sorted = slots
    .filter((slot) => matchesPreference(slot.startAt, timeZone, preference))
    .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  const picked: WorkshopSlotCandidate[] = [];
  const perDay = new Map<string, number>();
  for (const slot of sorted) {
    const day = formatLocalDate(slot.startAt, timeZone);
    const count = perDay.get(day) ?? 0;
    const last = picked[picked.length - 1];
    const overlaps = last && slot.startAt.getTime() < last.endAt.getTime();
    if (count < (preference.maxPerDay ?? Infinity) && !overlaps) {
      picked.push(slot);
      perDay.set(day, count + 1);
    }
  }
  return picked;
}

/** Weeks (7 days each) searched for free slots before giving up. */
export const SLOT_SEARCH_WEEKS = 8;

/** One page of the proposals among `found`; `after` skips the proposals of earlier pages. */
export function pageSlotProposals(
  found: WorkshopSlotCandidate[],
  timeZone: string,
  limit: number,
  preference: SlotPreference,
  after?: Date,
): { picked: WorkshopSlotCandidate[]; hasMore: boolean } {
  const open = pickSlotProposals(found, timeZone, preference).filter(
    (slot) => !after || slot.startAt > after,
  );
  return { picked: open.slice(0, limit), hasMore: open.length > limit };
}

/**
 * Searches week by week from `fromDate` until one proposal more than `limit` is known. `after` skips the
 * proposals of earlier pages; its week is searched again so the daily cap counts the same as before.
 */
export async function collectSlotProposals(input: {
  fromDate: string;
  timeZone: string;
  limit: number;
  preference: SlotPreference;
  after?: Date;
  loadWeek: (
    weekStart: string,
    nextWeekStart: string,
  ) => Promise<WorkshopSlotCandidate[]>;
}): Promise<{ picked: WorkshopSlotCandidate[]; hasMore: boolean }> {
  const { timeZone, limit, preference, after } = input;
  const afterDay = after ? formatLocalDate(after, timeZone) : '';
  const found: WorkshopSlotCandidate[] = [];
  const page = () =>
    pageSlotProposals(found, timeZone, limit, preference, after);
  let proposals = page();
  let weekStart = input.fromDate;
  for (
    let week = 0;
    week < SLOT_SEARCH_WEEKS && !proposals.hasMore;
    week += 1
  ) {
    const nextWeekStart = addIsoDays(weekStart, 7);
    if (nextWeekStart > afterDay) {
      found.push(...(await input.loadWeek(weekStart, nextWeekStart)));
      proposals = page();
    }
    weekStart = nextWeekStart;
  }
  return proposals;
}
