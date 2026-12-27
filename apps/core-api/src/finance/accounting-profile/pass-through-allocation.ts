import type { ResolvedAccountingAllocation } from './accounting-profile.types.js';

/**
 * AUT-4550: money paid in the customer's name. Its frozen allocation carries no revenue account: the export
 * books it to the profile's `passThroughAccount`, without a tax code.
 */
const PASS_THROUGH_CATEGORY_KEY = 'pass_through';

export function passThroughAllocation(
  debtorBase: ResolvedAccountingAllocation,
): ResolvedAccountingAllocation {
  return {
    ...debtorBase,
    sourceCategoryKey: PASS_THROUGH_CATEGORY_KEY,
    sourceCategoryLabel: 'Money paid for the customer',
    revenueAccount: 'PASS_THROUGH',
    taxRate: '0.00',
    taxTreatment: 'automatic',
    buKey: null,
  };
}

export const isPassThroughAllocation = (
  allocation: ResolvedAccountingAllocation,
): boolean => allocation.sourceCategoryKey === PASS_THROUGH_CATEGORY_KEY;
