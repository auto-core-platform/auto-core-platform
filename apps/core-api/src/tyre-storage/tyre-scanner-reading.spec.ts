import { describe, expect, it } from 'vitest';
import type { CreateTyreWheelDto } from '../tyre-measurement/tyre-measurement.dto.js';
import {
  isSameScannerReading,
  scannerReadingRef,
} from './tyre-scanner-reading.js';

const wheel = (
  position: CreateTyreWheelDto['position'],
  treadMiddleMm: number,
  damages: string[] = [],
): CreateTyreWheelDto => ({
  position,
  treadMiddleMm,
  season: 'WINTER',
  damages,
});

const ref = (
  wheels: CreateTyreWheelDto[],
  overrides: Partial<Parameters<typeof scannerReadingRef>[0]> = {},
) =>
  scannerReadingRef({
    tyreSetId: 'set-1',
    lastChangeEventId: 'event-1',
    latestMeasurementId: null,
    wheels,
    note: null,
    ...overrides,
  });

describe('scanner reading reference (AUT-1200)', () => {
  const wheels = [wheel('FL', 6.5, ['Cut', 'Bulge']), wheel('RR', 1)];

  it('is the same for the same reading, whatever the order of wheels and damages', () => {
    expect(ref(wheels)).toBe(
      ref([wheel('RR', 1), wheel('FL', 6.5, ['Bulge', 'Cut'])]),
    );
  });

  it('changes with a tread value, a damage or the note', () => {
    expect(ref(wheels)).not.toBe(
      ref([wheel('FL', 6.4, ['Cut', 'Bulge']), wheel('RR', 1)]),
    );
    expect(ref(wheels)).not.toBe(
      ref([wheel('FL', 6.5, ['Cut']), wheel('RR', 1)]),
    );
    expect(ref(wheels)).not.toBe(ref(wheels, { note: 'Scratch' }));
  });

  it('changes with the last event other than INSPECTED, so a check-out and check-in starts a new reading', () => {
    expect(ref(wheels)).not.toBe(ref(wheels, { lastChangeEventId: 'event-2' }));
    expect(ref(wheels, { lastChangeEventId: null })).toContain(':none:');
  });

  it('is scoped to the set', () => {
    expect(ref(wheels)).not.toBe(ref(wheels, { tyreSetId: 'set-2' }));
  });

  it('treats the same reading as a repeat only against the latest measurement', () => {
    const first = ref(wheels);
    const second = ref(wheels, { latestMeasurementId: 'm-1' });
    expect(second).not.toBe(first);
    expect(isSameScannerReading(first, second)).toBe(true);
    expect(isSameScannerReading(first, ref([wheel('FL', 6, [])]))).toBe(false);
    expect(
      isSameScannerReading(
        first,
        ref(wheels, { lastChangeEventId: 'event-2' }),
      ),
    ).toBe(false);
  });
});
