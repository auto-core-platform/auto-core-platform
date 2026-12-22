import { normalizePhone } from '../customer/customer-phone.util.js';
import { ERASED_BOOKING_EMAIL } from '../custom-fields/customer-erasure-residue.js';

/** AUT-3778: what an online request says about the person, compared with the customer record. */
export type RequesterContact = {
  customer_name: string;
  phone: string | null;
  email_normalized?: string | null;
};

export type RequesterCustomer =
  | {
      first_name?: string | null;
      last_name?: string | null;
      company_name?: string | null;
      phone?: string | null;
    }
  | null
  | undefined;

const fold = (value: string) =>
  value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('de-AT');

function nameDiffers(name: string, customer: RequesterCustomer): boolean {
  const first = customer?.first_name ?? '';
  const last = customer?.last_name ?? '';
  return ![`${first} ${last}`, `${last} ${first}`, customer?.company_name ?? '']
    .map(fold)
    .includes(fold(name));
}

/** The requested number when the customer does not already have it, else null. */
export function newRequesterPhone(
  request: RequesterContact,
  customer: RequesterCustomer,
): string | null {
  const requested = normalizePhone(request.phone);
  if (!requested || requested === normalizePhone(customer?.phone)) return null;
  return request.phone?.trim() ?? null;
}

/** Name and number to show on the order when either differs from the customer; null otherwise. */
export function deviatingRequester(
  request: RequesterContact,
  customer: RequesterCustomer,
): { name: string; phone: string | null } | null {
  if (request.email_normalized === ERASED_BOOKING_EMAIL) return null;
  const differs =
    nameDiffers(request.customer_name, customer) ||
    newRequesterPhone(request, customer) !== null;
  return differs
    ? {
        name: request.customer_name.trim(),
        phone: request.phone?.trim() || null,
      }
    : null;
}
