import type { KaufvertragContract } from './kaufvertrag-contract.js';

/** Synthetic contract facts of an Austrian sale without trade-in or deposit. */
export const BASE_CONTRACT: KaufvertragContract = {
  country: 'AT',
  plate: null,
  previous_owner_count: null,
  handover_items: null,
  pickerl_valid_until: null,
  handover_city: 'Wien',
  vat: null,
  trade_in: null,
  deposit: null,
  amount_due: '18500.00',
  payment_method: null,
  payment_terms: null,
  known_defects: null,
  shortening_reason: null,
  statutory_ends_on: '2028-10-08',
  improvement_extends: true,
  warranty_excluded: false,
  oral_promises: null,
};
