import {
  customerPhones,
  dedupePhones,
  type CustomerPhone,
  type StoredCustomerPhones,
} from '../customer-phones.js';
import type { CustomerMergeSide } from './customer-merge.fields.js';

export type MergedCustomerPhone = CustomerPhone & { side: CustomerMergeSide };

function phonesOf(
  customer: StoredCustomerPhones,
  side: CustomerMergeSide,
): MergedCustomerPhone[] {
  return customerPhones(customer).map((entry) => ({ ...entry, side }));
}

/**
 * All different numbers of both records, each with the record it comes from: the preferred number of the chosen side,
 * the one of the other side, then the further numbers of target and source. Nothing is dropped, also above the limit.
 */
export function mergeCustomerPhones(
  source: StoredCustomerPhones,
  target: StoredCustomerPhones,
  preferredSide: CustomerMergeSide,
): MergedCustomerPhone[] {
  const fromSource = phonesOf(source, 'source');
  const fromTarget = phonesOf(target, 'target');
  const [chosen, other] =
    preferredSide === 'source'
      ? [fromSource, fromTarget]
      : [fromTarget, fromSource];
  return dedupePhones([
    ...chosen.slice(0, 1),
    ...other.slice(0, 1),
    ...fromTarget.slice(1),
    ...fromSource.slice(1),
  ]);
}
