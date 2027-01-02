import { describe, expect, it } from 'vitest';
import {
  UI_AUDIT_BOOKING_SPECS,
  workdayOffset,
  bookingReason,
  buildBookingRow,
  missingBookingSpecs,
  normalizeSeedPlate,
} from './ui-audit-booking.js';

describe('ui-audit-booking', () => {
  const held = UI_AUDIT_BOOKING_SPECS.filter((spec) => spec.status === 'HELD');

  it('covers the six named held cases plus a rejected and an expired request', () => {
    expect(held.map((spec) => spec.key)).toEqual([
      '01',
      '02',
      '03',
      '04',
      '05',
      '06',
    ]);
    expect(UI_AUDIT_BOOKING_SPECS.map((spec) => spec.status).slice(6)).toEqual([
      'REJECTED',
      'EXPIRED',
    ]);
    expect(held.filter((spec) => spec.holdHours === 1)).toHaveLength(1);
  });

  it('never lets two held requests overlap on one bay', () => {
    const minutes = {
      service: 120,
      inspection_57a: 60,
      tyre_change: 30,
      diagnosis: 60,
      other: 60,
    };
    const ranges = held.map((spec) => ({
      bay: spec.bay,
      start: spec.slot.day * 24 * 60 + spec.slot.hour * 60,
      end:
        spec.slot.day * 24 * 60 +
        spec.slot.hour * 60 +
        minutes[spec.appointmentTypeKey],
    }));
    for (const [index, a] of ranges.entries()) {
      for (const b of ranges.slice(index + 1)) {
        if (a.bay === b.bay) {
          expect(a.start < b.end && b.start < a.end).toBe(false);
        }
      }
    }
  });

  it.each(UI_AUDIT_BOOKING_SPECS.filter((spec) => spec.status === 'HELD'))(
    'puts held request $key on a MAIN bay at least two workdays out',
    (spec) => {
      expect(spec.bay).toBeGreaterThanOrEqual(0);
      expect(spec.bay).toBeLessThan(3);
      expect(spec.slot.day).toBeGreaterThanOrEqual(2);
    },
  );

  it.each([
    ['2026-12-14T10:00:00.000Z', 2, 2],
    ['2026-12-10T10:00:00.000Z', 2, 4],
    ['2026-12-11T10:00:00.000Z', 2, 4],
    ['2026-12-12T10:00:00.000Z', 1, 2],
  ])(
    'counts workdays after %s: %i -> +%i days, never a weekend',
    (iso, n, offset) => {
      expect(workdayOffset(n, new Date(iso))).toBe(offset);
    },
  );

  it('uses unique markers', () => {
    const keys = UI_AUDIT_BOOKING_SPECS.map((spec) => spec.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('normalizes plates like the public form', () => {
    expect(normalizeSeedPlate('w-123 ua')).toBe('W123UA');
  });

  it('returns only specs that are not seeded yet', () => {
    expect(missingBookingSpecs(new Set())).toHaveLength(
      UI_AUDIT_BOOKING_SPECS.length,
    );
    expect(
      missingBookingSpecs(new Set(['UIA-BR-01'])).map((s) => s.key),
    ).not.toContain('01');
  });

  describe('buildBookingRow', () => {
    const now = new Date('2026-12-10T10:00:00.000Z');
    const type = { id: 'type-1', default_duration_minutes: 60 };
    const place = { tenantId: 't1', siteId: 's1', bayId: 'bay-1' };
    const spec = (key: string) =>
      UI_AUDIT_BOOKING_SPECS.find((candidate) => candidate.key === key)!;

    it('gives a held request a bay, a relative hold and the marker', () => {
      const row = buildBookingRow(spec('06'), type, place, now);
      expect(row.bay_id).toBe('bay-1');
      expect(row.status).toBe('HELD');
      expect(row.hold_expires_at).toEqual(new Date('2026-12-10T11:00:00.000Z'));
      expect(row.message).toMatch(/^UIA-BR-06 /);
      expect(row.reason).toBeNull();
      expect(row.tenant_id).toBe('t1');
      expect(row.site_id).toBe('s1');
    });

    it('releases bay and hold of a rejected or expired request', () => {
      const rejected = buildBookingRow(spec('07'), type, place, now);
      expect(rejected.bay_id).toBeNull();
      expect(rejected.hold_expires_at).toBeNull();
      expect(rejected.reason).toBe('NO_CAPACITY');
      expect(bookingReason('EXPIRED')).toBe('EXPIRED');
      expect(bookingReason('HELD')).toBeNull();
    });
  });
});
