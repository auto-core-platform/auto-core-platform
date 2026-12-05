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
  /** The set's latest measurement, so a correction back to an earlier value is a new reading. */
  latestMeasurementId: string | null;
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
  return `scanner:${input.tyreSetId}:${input.lastChangeEventId ?? 'none'}:${input.latestMeasurementId ?? 'none'}:${hash}`;
}

/** Whether a stored reference is the same reading, in the same epoch, as a new one (the latest measurement id differs). */
export function isSameScannerReading(stored: string, next: string): boolean {
  const a = stored.split(':');
  const b = next.split(':');
  return (
    a.length === 5 &&
    b.length === 5 &&
    a[0] === b[0] &&
    a[1] === b[1] &&
    a[2] === b[2] &&
    a[4] === b[4]
  );
}
