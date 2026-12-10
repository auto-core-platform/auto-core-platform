import {
  UI_AUDIT_BOOKING_SPECS,
  bookingReason,
  buildBookingRow,
  missingBookingSpecs,
  normalizeSeedPlate,
} from './ui-audit-booking.js';

describe('ui-audit-booking', () => {
  const held = UI_AUDIT_BOOKING_SPECS.filter((spec) => spec.status === 'HELD');

  it('covers the held cases plus a rejected and an expired request', () => {
    expect(held.length).toBeGreaterThanOrEqual(5);
    expect(UI_AUDIT_BOOKING_SPECS.some((s) => s.status === 'REJECTED')).toBe(
      true,
    );
    expect(UI_AUDIT_BOOKING_SPECS.some((s) => s.status === 'EXPIRED')).toBe(
      true,
    );
    expect(held.some((spec) => spec.holdHours === 1)).toBe(true);
  });

  it('never holds one bay twice at the same slot', () => {
    const slots = held.map(
      (spec) => `${spec.bay}:${spec.slot.day}:${spec.slot.hour}`,
    );
    expect(new Set(slots).size).toBe(slots.length);
  });

  it('keeps held slots after the seed orders (last order day is +1)', () => {
    for (const spec of held) {
      expect(spec.slot.day).toBeGreaterThanOrEqual(2);
      expect(spec.bay).toBeDefined();
    }
  });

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
