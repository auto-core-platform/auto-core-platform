import { calculateNova, validateNovaIsoDate } from './calculate-nova.js';
import { resolveTariffVersion } from './tariff-table.js';
import type { CalculateNovaInput, CalculateNovaResult } from './types.js';

export const PREVIOUS_YEAR_TARIFF_RULE_ID =
  'tariff.previous_year_contract_before_december';

export interface NovaTariffOption {
  tariffVersionId: string;
  tariffYear: number;
  novaAmountEuro: number;
  ratePercentApplied: number;
  appliedRuleIds: string[];
}

export interface NovaTransitionRule {
  ruleId: string;
  /** Both results; the first one is the proposed (lower) one. */
  options: NovaTariffOption[];
}

export type NovaResultWithTransitionRule = CalculateNovaResult & {
  transitionRule?: NovaTransitionRule;
};

/**
 * § 6 Abs. 7 NoVAG: with a binding written contract before 1 December and
 * delivery before 1 April of the following year, the values valid until
 * 31 December may still be used. Returns that day, else undefined.
 */
function previousYearReferenceDate(
  contractDate: string,
  taxableEventDate: string,
): string | undefined {
  const year = Number(contractDate.slice(0, 4));
  const applies =
    contractDate < `${year}-12-01` &&
    taxableEventDate >= `${year + 1}-01-01` &&
    taxableEventDate < `${year + 1}-04-01`;
  return applies ? `${year}-12-31` : undefined;
}

function toOption(
  result: CalculateNovaResult,
  tariffYear: number,
): NovaTariffOption {
  return {
    tariffVersionId: result.tariffVersionId,
    tariffYear,
    novaAmountEuro: result.novaAmountEuro,
    ratePercentApplied: result.ratePercentApplied,
    appliedRuleIds: result.appliedRuleIds,
  };
}

/** Adds the previous year's result to `current` and proposes the lower of both. */
export function applyPreviousYearTariffRule(
  input: CalculateNovaInput,
  contractDate: string,
  current: CalculateNovaResult,
): NovaResultWithTransitionRule {
  const referenceDate = previousYearReferenceDate(
    validateNovaIsoDate(contractDate, 'contractDate'),
    input.taxableEventDate,
  );
  if (!referenceDate) return current;
  const tariff = resolveTariffVersion(
    input.vehicleClass ?? 'passenger_z3',
    referenceDate,
  );
  if (!tariff) return current;

  const calculated = calculateNova(input, tariff.id);
  if (calculated.novaAmountEuro === current.novaAmountEuro) return current;
  const previous: CalculateNovaResult = {
    ...calculated,
    appliedRuleIds: [
      ...calculated.appliedRuleIds,
      PREVIOUS_YEAR_TARIFF_RULE_ID,
    ],
    // The older tariff is intended here.
    warnings: calculated.warnings.filter(
      (warning) => warning !== 'tariff_outside_taxable_event_date',
    ),
  };

  const year = Number(referenceDate.slice(0, 4));
  const previousOption = toOption(previous, year);
  const currentOption = toOption(current, year + 1);
  const previousIsLower = previous.novaAmountEuro < current.novaAmountEuro;
  return {
    ...(previousIsLower ? previous : current),
    transitionRule: {
      ruleId: PREVIOUS_YEAR_TARIFF_RULE_ID,
      options: previousIsLower
        ? [previousOption, currentOption]
        : [currentOption, previousOption],
    },
  };
}
