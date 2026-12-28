import type { WorkshopSlotCandidate } from './workshop-planner.slots.js';

/**
 * Picks the earliest proposals for a phone call: slots sorted by start, each one starting after the previous
 * proposal ends, so the list offers distinct choices (08:00, 11:00, next day) instead of 08:00, 08:30, 09:00.
 */
export function pickSlotProposals(
  slots: WorkshopSlotCandidate[],
  limit: number,
): WorkshopSlotCandidate[] {
  // Stable: at the same start the engine's bay preference order stays (AUT-3842).
  const sorted = [...slots].sort(
    (a, b) => a.startAt.getTime() - b.startAt.getTime(),
  );
  const picked: WorkshopSlotCandidate[] = [];
  for (const slot of sorted) {
    if (picked.length >= limit) {
      break;
    }
    const last = picked[picked.length - 1];
    if (!last || slot.startAt.getTime() >= last.endAt.getTime()) {
      picked.push(slot);
    }
  }
  return picked;
}
