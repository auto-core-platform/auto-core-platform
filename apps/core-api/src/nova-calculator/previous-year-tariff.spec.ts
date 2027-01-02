import { describe, expect, it } from 'vitest';
import { calculateNova } from './calculate-nova.js';
import {
  applyPreviousYearTariffRule,
  PREVIOUS_YEAR_TARIFF_RULE_ID,
} from './previous-year-tariff.js';
import { resolveTariffVersion } from './tariff-table.js';
import type { CalculateNovaInput } from './types.js';

function run(
  contractDate: string,
  taxableEventDate: string,
  overrides: Partial<CalculateNovaInput> = {},
) {
  const input: CalculateNovaInput = {
    netPriceEuro: 30000,
    co2GramsPerKm: 121,
    emissionCycle: 'WLTP',
    driveType: 'ICE',
    taxableEventDate,
    ...overrides,
  };
  const tariff = resolveTariffVersion(
    input.vehicleClass ?? 'passenger_z3',
    taxableEventDate,
  )!;
  return applyPreviousYearTariffRule(
    input,
    contractDate,
    calculateNova(input, tariff.id),
  );
}

describe('applyPreviousYearTariffRule (§ 6 Abs. 7 NoVAG)', () => {
  it('proposes the 2026 tariff and shows 2027 for contract 30.11.2026, delivery 31.03.2027', () => {
    const result = run('2026-11-30', '2027-03-31');

    expect(result.novaAmountEuro).toBe(1450);
    expect(result.tariffVersionId).toBe('at-m1-2026');
    expect(result.appliedRuleIds).toContain(PREVIOUS_YEAR_TARIFF_RULE_ID);
    expect(result.warnings).not.toContain('tariff_outside_taxable_event_date');
    expect(result.transitionRule?.ruleId).toBe(PREVIOUS_YEAR_TARIFF_RULE_ID);
    expect(result.transitionRule?.options).toEqual([
      expect.objectContaining({ tariffYear: 2026, novaAmountEuro: 1450 }),
      expect.objectContaining({
        tariffYear: 2027,
        tariffVersionId: 'at-m1-2027',
        novaAmountEuro: 1750,
      }),
    ]);
  });

  it.each([
    ['contract on 1 December', '2026-12-01', '2027-03-31'],
    ['delivery on 1 April', '2026-11-30', '2027-04-01'],
    ['contract two years before delivery', '2025-11-30', '2027-03-15'],
    ['delivery in the contract year', '2027-02-01', '2027-03-15'],
  ])('keeps only the tariff of 2027 for %s', (_name, contract, delivery) => {
    const result = run(contract, delivery);

    expect(result.novaAmountEuro).toBe(1750);
    expect(result.tariffVersionId).toBe('at-m1-2027');
    expect(result.transitionRule).toBeUndefined();
    expect(result.appliedRuleIds).not.toContain(PREVIOUS_YEAR_TARIFF_RULE_ID);
  });

  it('offers no choice when both years give the same amount', () => {
    const result = run('2026-11-30', '2027-03-31', { driveType: 'BEV' });

    expect(result.novaAmountEuro).toBe(0);
    expect(result.transitionRule).toBeUndefined();
  });

  it('rejects a contract date that is not a calendar day', () => {
    expect(() => run('2026-11-31', '2027-03-31')).toThrow(
      'contractDate must be an ISO date (YYYY-MM-DD)',
    );
  });
});
