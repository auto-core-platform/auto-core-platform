import { describe, expect, it, vi } from 'vitest';
import {
  accruedLeaveMinutes,
  extraLeaveFromYear,
  leaveEntitlementMonths,
  loadLeaveCountry,
  suggestedLeaveRaiseMinutes,
} from './hr-leave.entitlement.js';
import { entitledAllowanceMinutes } from './hr-leave.helpers.js';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
/** 25 days at 8 hours. */
const ANNUAL = 25 * 480;

describe('hire year entitlement (AUT-4241)', () => {
  it.each([
    ['AT', '2026-03-01', 25],
    ['AT', '2026-07-01', 25],
    ['AT', '2026-09-01', 8.3],
    ['DE', '2026-03-01', 25],
    ['DE', '2026-07-01', 12.5],
    ['DE', '2026-09-01', 8.3],
  ] as const)('%s: hire on %s gives %d days', (country, hired, days) => {
    const minutes = entitledAllowanceMinutes(ANNUAL, day(hired), 2026, country);
    expect(Math.round((minutes / 480) * 10) / 10).toBe(days);
  });

  it('counts started months in AT and full months in DE', () => {
    expect(leaveEntitlementMonths(day('2026-09-15'), 2026, 'AT')).toBe(4);
    expect(leaveEntitlementMonths(day('2026-09-15'), 2026, 'DE')).toBe(3);
    expect(leaveEntitlementMonths(day('2026-12-02'), 2026, 'DE')).toBe(0);
  });

  it('keeps the cut-off days: AT up to 1 July, DE up to 30 June', () => {
    expect(leaveEntitlementMonths(day('2026-07-02'), 2026, 'AT')).toBe(6);
    expect(leaveEntitlementMonths(day('2026-06-30'), 2026, 'DE')).toBe(12);
  });

  it('gives nothing for a hire in the following year', () => {
    expect(leaveEntitlementMonths(day('2027-01-01'), 2026, 'AT')).toBe(0);
    expect(leaveEntitlementMonths(day('2027-01-01'), 2026, 'DE')).toBe(0);
  });
});

describe('accruedLeaveMinutes', () => {
  const hired = day('2026-03-01');

  it('earns one twelfth per started month (AT) or full month (DE)', () => {
    expect(accruedLeaveMinutes(12000, hired, day('2026-05-15'), 'AT')).toBe(
      3000,
    );
    expect(accruedLeaveMinutes(12000, hired, day('2026-05-15'), 'DE')).toBe(
      2000,
    );
  });

  it('is null before the hire date, after six months and without hire date', () => {
    expect(
      accruedLeaveMinutes(12000, hired, day('2026-02-28'), 'AT'),
    ).toBeNull();
    expect(
      accruedLeaveMinutes(12000, hired, day('2026-09-01'), 'AT'),
    ).toBeNull();
    expect(
      accruedLeaveMinutes(12000, null, day('2026-05-15'), 'AT'),
    ).toBeNull();
  });
});

describe('25 years of service (AT)', () => {
  it('starts in the calendar year with the larger part of the 26th year', () => {
    expect(extraLeaveFromYear(day('2001-03-01'))).toBe(2026);
    expect(extraLeaveFromYear(day('2001-07-01'))).toBe(2026);
    expect(extraLeaveFromYear(day('2001-09-01'))).toBe(2027);
  });

  const input = {
    country: 'AT' as const,
    serviceFrom: day('2001-03-01'),
    year: 2026,
    weeklyMinutes: 5 * 480,
    annualMinutes: ANNUAL,
  };

  it('suggests six weeks (30 days at five days a week)', () => {
    expect(suggestedLeaveRaiseMinutes(input)).toBe(30 * 480);
  });

  it('leaves an equal or higher hand-entered allowance alone', () => {
    for (const annualMinutes of [30 * 480, 35 * 480]) {
      expect(
        suggestedLeaveRaiseMinutes({ ...input, annualMinutes }),
      ).toBeNull();
    }
  });

  it('suggests nothing in DE, too early, without service date or working time', () => {
    for (const patch of [
      { country: 'DE' as const },
      { year: 2025 },
      { serviceFrom: null },
      { weeklyMinutes: 0 },
    ]) {
      expect(suggestedLeaveRaiseMinutes({ ...input, ...patch })).toBeNull();
    }
  });
});

describe('loadLeaveCountry', () => {
  it('reads the legal entity of the MAIN site of the tenant, AT without one', async () => {
    const findFirst = vi
      .fn()
      .mockResolvedValueOnce({ legal_entity: { country_iso: 'DE' } })
      .mockResolvedValueOnce(null);
    const db = { site: { findFirst } } as any;

    await expect(loadLeaveCountry(db, 'tenant-1')).resolves.toBe('DE');
    await expect(loadLeaveCountry(db, 'tenant-1')).resolves.toBe('AT');
    expect(findFirst).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', code: 'MAIN', is_active: true },
      select: { legal_entity: { select: { country_iso: true } } },
    });
  });
});
