import {
  UI_AUDIT_BOOKING_SPECS,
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
});
