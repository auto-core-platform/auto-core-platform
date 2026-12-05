import { createHash } from 'node:crypto';
import type { CreateTyreWheelDto } from '../tyre-measurement/tyre-measurement.dto.js';

/**
 * Reference of a scanner reading (ADR-0044 section 9). It names the set, the set's last event other than
 * `INSPECTED` and the content of the reading, so the same reading since that event maps to the same reference
 * (`TyreMeasurement.source_ref` is unique per tenant), while a check-out and check-in in between starts a new one.
 */
export function scannerReadingRef(input: {
  tyreSetId: string;
  lastChangeEventId: string | null;
  wheels: readonly CreateTyreWheelDto[];
  note: string | null;
}): string {
  const content = {
    wheels: [...input.wheels]
      .map((wheel) => ({
        position: wheel.position,
        middle: wheel.treadMiddleMm,
        damages: [...(wheel.damages ?? [])].sort(),
      }))
      .sort((a, b) => a.position.localeCompare(b.position)),
    note: input.note,
  };
  const hash = createHash('sha256')
    .update(JSON.stringify(content))
    .digest('hex');
  return `scanner:${input.tyreSetId}:${input.lastChangeEventId ?? 'none'}:${hash}`;
}
