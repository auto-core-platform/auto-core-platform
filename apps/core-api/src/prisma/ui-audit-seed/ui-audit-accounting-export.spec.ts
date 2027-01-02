import { describe, expect, it } from 'vitest';
import {
  UI_AUDIT_BLOCKED_CASES,
  UI_AUDIT_RZL_PROFILE,
  previousMonthEnd,
  withoutFrozenAllocations,
} from './ui-audit-accounting-export.js';
import { isRzlProfileCode } from '../../finance/accounting-profile/accounting-profile.codes.js';
import { computeRzlExportMissingFields } from '../../finance/accounting-profile/accounting-profile-export-readiness.js';

describe('ui-audit accounting export seed', () => {
  it('uses an enabled RZL profile without export gaps', () => {
    expect(isRzlProfileCode(UI_AUDIT_RZL_PROFILE.profile_code)).toBe(true);
    expect(UI_AUDIT_RZL_PROFILE.is_enabled).toBe(true);
    expect(
      computeRzlExportMissingFields({
        profileCode: UI_AUDIT_RZL_PROFILE.profile_code,
        formatVersion: UI_AUDIT_RZL_PROFILE.format_version,
        chart: UI_AUDIT_RZL_PROFILE.chart,
        accountLength: UI_AUDIT_RZL_PROFILE.account_length,
        defaultDebtorAccount: UI_AUDIT_RZL_PROFILE.default_debtor_account,
        serializerParams: UI_AUDIT_RZL_PROFILE.serializer_params.rzl,
      }),
    ).toEqual([]);
  });

  it('blocks documents for three different reasons with unique keys', () => {
    const reasons = new Set(UI_AUDIT_BLOCKED_CASES.map((c) => c.blocked));
    const keys = new Set(UI_AUDIT_BLOCKED_CASES.map((c) => c.key));
    expect(reasons.size).toBe(3);
    expect(keys.size).toBe(UI_AUDIT_BLOCKED_CASES.length);
  });

  it('finds the last day of the previous month across month and year ends', () => {
    expect(previousMonthEnd(new Date('2026-12-08T10:00:00Z'))).toBe(
      '2026-11-30',
    );
    expect(previousMonthEnd(new Date('2027-01-15T10:00:00Z'))).toBe(
      '2026-12-31',
    );
    expect(previousMonthEnd(new Date('2027-03-01T12:00:00Z'))).toBe(
      '2027-02-28',
    );
    // 23:30 UTC is already the next day in Vienna.
    expect(previousMonthEnd(new Date('2026-11-30T23:30:00Z'))).toBe(
      '2026-11-30',
    );
  });

  it('removes frozen allocations from the snapshot lines only', () => {
    const snapshot = {
      tax_mode: 'STANDARD',
      items: [{ id: 'a', gross: '12.00', accounting_allocation: { x: 1 } }],
    };
    expect(withoutFrozenAllocations(snapshot)).toEqual({
      tax_mode: 'STANDARD',
      items: [{ id: 'a', gross: '12.00' }],
    });
    expect(withoutFrozenAllocations(null)).toBeNull();
  });
});
