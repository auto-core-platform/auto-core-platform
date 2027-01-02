import { describe, expect, it } from 'vitest';
import {
  claimPartiesFor,
  dayToDate,
  followUpDate,
  hasArrivalFindings,
} from './arrival.rules.js';

describe('arrival rules', () => {
  it('counts damage and missing equipment as findings, nothing else', () => {
    expect(hasArrivalFindings({})).toBe(false);
    expect(hasArrivalFindings({ damages: [], missing_items: [] })).toBe(false);
    expect(hasArrivalFindings({ damages: [{}] })).toBe(true);
    expect(hasArrivalFindings({ missing_items: ['Tow bar'] })).toBe(true);
  });

  it('claims damage against the carrier and missing parts against the manufacturer', () => {
    expect(claimPartiesFor({ damages: [{}] })).toEqual(['CARRIER']);
    expect(claimPartiesFor({ missing_items: ['Tow bar'] })).toEqual([
      'MANUFACTURER',
    ]);
    expect(claimPartiesFor({ damages: [{}], missing_items: ['x'] })).toEqual([
      'CARRIER',
      'MANUFACTURER',
    ]);
    expect(claimPartiesFor({})).toEqual([]);
  });

  it('adds the carrier days to the reported day across a month end', () => {
    expect(followUpDate(dayToDate('2026-01-30'), 3)).toEqual(
      dayToDate('2026-02-02'),
    );
    expect(followUpDate(dayToDate('2026-01-30'), null)).toBeNull();
  });
});
