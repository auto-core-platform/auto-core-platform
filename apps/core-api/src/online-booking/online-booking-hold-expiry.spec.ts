import { describe, expect, it } from 'vitest';
import { holdExpiry } from './online-booking-hold-expiry.js';

// Pure calendar arithmetic: every instant is passed in, nothing is compared with the current date.
const openingHours = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  is_closed: weekday > 5,
  open_time: '07:30',
  close_time: '17:00',
}));

function holiday(
  date: string,
  over: { is_closed?: boolean; open?: string; repeats?: boolean } = {},
) {
  return {
    name: 'Holiday',
    observed_on: new Date(`${date}T00:00:00.000Z`),
    repeats_annually: over.repeats ?? false,
    is_closed: over.is_closed ?? true,
    open_time: over.open ?? null,
    close_time: over.open ? '12:00' : null,
  };
}

// December 2026 in Vienna is UTC+1; 12 December is a Saturday.
const vienna = (local: string) => new Date(`${local}:00+01:00`);

function expiry(
  requestedAt: string,
  over: {
    slot?: string;
    ttlHours?: number;
    holidays?: ReturnType<typeof holiday>[];
  } = {},
): string {
  return holdExpiry({
    now: vienna(requestedAt),
    ttlHours: over.ttlHours ?? 24,
    slotStart: vienna(over.slot ?? '2026-12-18T10:00'),
    timeZone: 'Europe/Vienna',
    holidays: over.holidays ?? [],
    openingHours,
  }).toISOString();
}

const iso = (local: string) => vienna(local).toISOString();

describe('holdExpiry (AUT-3805)', () => {
  it('WHEN a request arrives Saturday 13:00 THEN the hold runs until Monday 09:30', () => {
    expect(expiry('2026-12-12T13:00')).toBe(iso('2026-12-14T09:30'));
  });

  it('WHEN Monday is a holiday THEN the hold runs until Tuesday 09:30', () => {
    expect(
      expiry('2026-12-12T13:00', { holidays: [holiday('2026-12-14')] }),
    ).toBe(iso('2026-12-15T09:30'));
  });

  it('WHEN a yearly holiday falls on the day THEN it counts too', () => {
    expect(
      expiry('2026-12-12T13:00', {
        holidays: [holiday('2025-12-14', { repeats: true })],
      }),
    ).toBe(iso('2026-12-15T09:30'));
  });

  it('WHEN a holiday has its own short hours THEN they set the opening', () => {
    expect(
      expiry('2026-12-12T13:00', {
        holidays: [holiday('2026-12-14', { is_closed: false, open: '09:00' })],
      }),
    ).toBe(iso('2026-12-14T11:00'));
  });

  it('WHEN the appointment is Monday early THEN the hold ends at its start', () => {
    expect(expiry('2026-12-12T13:00', { slot: '2026-12-14T08:00' })).toBe(
      iso('2026-12-14T08:00'),
    );
  });

  it('WHEN the plain end is past the appointment THEN the hold ends at its start', () => {
    expect(
      expiry('2026-12-14T08:00', { ttlHours: 48, slot: '2026-12-15T10:00' }),
    ).toBe(iso('2026-12-15T10:00'));
  });

  it('WHEN the end falls within opening hours THEN the hold time is unchanged', () => {
    expect(expiry('2026-12-14T10:00')).toBe(iso('2026-12-15T10:00'));
    expect(expiry('2026-12-14T17:00')).toBe(iso('2026-12-15T17:00'));
  });

  it('WHEN the end falls before opening THEN two hours after that day opens', () => {
    expect(expiry('2026-12-14T05:00')).toBe(iso('2026-12-15T09:30'));
  });

  it('WHEN the end falls after closing THEN two hours after the next opening', () => {
    expect(expiry('2026-12-14T18:00')).toBe(iso('2026-12-16T09:30'));
  });
});
