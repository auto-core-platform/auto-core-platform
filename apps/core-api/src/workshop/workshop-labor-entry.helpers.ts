import { BadRequestException } from '@nestjs/common';
import {
  findShiftSpans,
  type SequenceEvent,
} from '../hr/hr-attendance-sequence.js';

/** Rounding slack between the attendance punch and the clocked time (both are set a few seconds apart). */
const PRESENCE_TOLERANCE_MS = 60_000;

export type LaborInterval = { startedAt: Date; endedAt: Date | null };

/**
 * True when clocked time is not fully covered by one attendance shift of the employee (AUT-3001). A shift that is
 * still open lasts until `now`; time of an entry that is still running counts until `now` as well.
 */
export function isOutsideAttendance(
  entry: LaborInterval,
  attendance: readonly SequenceEvent[],
  now: Date,
): boolean {
  const sorted = [...attendance].sort(
    (a, b) => a.occurredAt.getTime() - b.occurredAt.getTime(),
  );
  const spans = findShiftSpans(sorted).map((span) => ({
    start: span.start.occurredAt.getTime(),
    end: span.end.occurredAt.getTime(),
  }));
  const lastIn = sorted.at(-1);
  if (lastIn && lastIn.type !== 'CLOCK_OUT') {
    const open = [...sorted].reverse().find((e) => e.type === 'CLOCK_IN');
    if (open)
      spans.push({ start: open.occurredAt.getTime(), end: now.getTime() });
  }
  const start = entry.startedAt.getTime();
  const end = (entry.endedAt ?? now).getTime();
  return !spans.some(
    (span) =>
      start >= span.start - PRESENCE_TOLERANCE_MS &&
      end <= span.end + PRESENCE_TOLERANCE_MS,
  );
}

/** New interval of a corrected entry: end after start and not in the future. */
export function resolveCorrectedInterval(
  current: { startedAt: Date },
  dto: { startedAt?: string; endedAt: string },
  now: Date,
): { startedAt: Date; endedAt: Date } {
  const startedAt = dto.startedAt ? new Date(dto.startedAt) : current.startedAt;
  const endedAt = new Date(dto.endedAt);
  if (isNaN(startedAt.getTime()) || isNaN(endedAt.getTime())) {
    throw new BadRequestException('Invalid time');
  }
  if (endedAt.getTime() <= startedAt.getTime()) {
    throw new BadRequestException('The end must be after the start');
  }
  if (endedAt.getTime() > now.getTime() + 2 * 60_000) {
    throw new BadRequestException('The end must not be in the future');
  }
  return { startedAt, endedAt };
}
