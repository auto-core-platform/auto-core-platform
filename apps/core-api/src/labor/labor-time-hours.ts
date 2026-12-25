import { awToHours } from './labor-aw-hours.js';
import type { LaborTimeResolution } from './labor-resolve.helpers.js';

/** Adds the hours of the resolved time and of every candidate; ambiguous stays without a time. */
export function withStandardHours<T extends LaborTimeResolution>(
  resolved: T,
  awMinutes: number,
) {
  const hours = (aw: number) => awToHours(aw, awMinutes).toNumber();
  if (resolved.timeSource !== 'AMBIGUOUS') {
    return { ...resolved, standardHours: hours(Number(resolved.standardAw)) };
  }
  return {
    ...resolved,
    standardHours: null,
    candidates: resolved.candidates.map((candidate) => ({
      ...candidate,
      standardHours: hours(candidate.standardAw),
    })),
  };
}
