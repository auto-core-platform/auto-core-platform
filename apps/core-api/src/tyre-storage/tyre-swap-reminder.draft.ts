import type { CustomerType, DisplayLanguage } from '@prisma/client';
import { resolveCustomerDocumentLanguage } from '../common/i18n/customer-document-language.js';
import { buildEmailGreeting } from '../customer/customer-salutation.js';
import { isPlainEmailAddress } from '../notifications/email/email-address.js';
import type { EmailDraft } from '../notifications/notification-outbox.email-columns.js';
import { renderTyreSwapReminderEmail } from '../notifications/templates/customer-email-templates.js';

export type TyreSwapReminderCustomer = {
  id: string;
  type: CustomerType;
  email: string | null;
  first_name: string;
  last_name: string;
  company_name: string | null;
  salutation: Parameters<typeof buildEmailGreeting>[0]['salutation'];
  title: string | null;
  title_suffix: string | null;
  letter_salutation: string | null;
  preferred_language: DisplayLanguage | null;
};

/**
 * The season-swap reminder of one stored set, or null when the customer has no plain address to send it to.
 * The booking link is optional: without online booking the message offers a phone appointment.
 */
export function buildTyreSwapReminderDraft(input: {
  customer: TyreSwapReminderCustomer;
  tyreSetLabel: string;
  vehiclePlate: string | null;
  sellerName: string;
  bookingUrl: string | null;
  tenantDefaultLocale: DisplayLanguage;
}): EmailDraft | null {
  const recipientEmail = input.customer.email?.trim() ?? '';
  if (!isPlainEmailAddress(recipientEmail)) {
    return null;
  }
  const documentLocale = resolveCustomerDocumentLanguage(
    input.customer,
    input.tenantDefaultLocale,
  );
  try {
    return renderTyreSwapReminderEmail({
      recipientEmail,
      senderName: input.sellerName,
      tyreSetLabel: input.tyreSetLabel,
      vehiclePlate: input.vehiclePlate,
      bookingUrl: input.bookingUrl,
      documentLocale,
      greeting: buildEmailGreeting(input.customer, documentLocale),
    });
  } catch {
    return null;
  }
}

/** `<origin>/book/<slug>?type=<id>`: the public booking page with the tyre change type preselected. */
export function buildTyreSwapBookingUrl(input: {
  origin: string;
  publicSlug: string;
  appointmentTypeId: string;
}): string {
  const base = input.origin.replace(/\/$/, '');
  return `${base}/book/${encodeURIComponent(input.publicSlug)}?type=${encodeURIComponent(input.appointmentTypeId)}`;
}
