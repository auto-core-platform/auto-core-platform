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

/** AUT-4555: NoVA is booked to the profile's `novaAccount`, in the same way. */
const NOVA_CATEGORY_KEY = 'nova';

export function novaAllocation(
  debtorBase: ResolvedAccountingAllocation,
): ResolvedAccountingAllocation {
  return {
    ...passThroughAllocation(debtorBase),
    sourceCategoryKey: NOVA_CATEGORY_KEY,
    sourceCategoryLabel: 'NoVA',
    revenueAccount: 'NOVA',
  };
}

export const isNovaAllocation = (
  allocation: ResolvedAccountingAllocation,
): boolean => allocation.sourceCategoryKey === NOVA_CATEGORY_KEY;
