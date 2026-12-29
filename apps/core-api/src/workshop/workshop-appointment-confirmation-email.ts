import type { DisplayLanguage } from '../common/i18n/display-language.js';
import { resolveCustomerDocumentLanguage } from '../common/i18n/customer-document-language.js';
import {
  buildEmailGreeting,
  type SalutationCustomer,
} from '../customer/customer-salutation.js';
import { isPlainEmailAddress } from '../notifications/email/email-address.js';
import type { EmailDraft } from '../notifications/notification-outbox.email-columns.js';
import { renderAppointmentConfirmationEmail } from '../notifications/templates/customer-email-templates.js';

export type AppointmentConfirmationRefusalCode =
  | 'NO_CUSTOMER'
  | 'EMAIL_MISSING'
  | 'EMAIL_INVALID'
  | 'EMAIL_NOT_CONFIRMED'
  | 'NOT_BUILDABLE';

export interface AppointmentConfirmationEmailInput {
  customer:
    | ({
        id: string;
        contact_email_ok: boolean;
        email: string | null;
        preferred_language?: DisplayLanguage | null;
      } & Partial<SalutationCustomer>)
    | null;
  vehicle: { make: string; model: string };
  sellerName: string;
  orderNumber: string;
  /** The time the customer brings the car (AUT-4622). */
  startAt: Date;
  keyDrop?: boolean;
  /** Promised pickup (AUT-4130); left out of the mail without one. */
  pickupAt?: Date | null;
  timeZone: string;
  tenantDefaultLocale: DisplayLanguage;
}

export type AppointmentConfirmationBuildResult =
  | { ok: true; draft: EmailDraft }
  | { ok: false; reason: AppointmentConfirmationRefusalCode };

const KEY_DROP_LABEL: Record<DisplayLanguage, string> = {
  de: '(Schlüsselabgabe)',
  en: '(key drop)',
};

/** "11.12.2026, 09:30" in the site time zone, so the mail names the time the customer sees on the clock. */
export function formatAppointmentLabel(
  startAt: Date,
  timeZone: string,
  locale: DisplayLanguage,
): string {
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'de-AT', {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(startAt);
}

/** The appointment confirmation mail of a scheduled order (AUT-2079). Pure: refusals carry a code, never an address. */
export function buildAppointmentConfirmationEmail(
  input: AppointmentConfirmationEmailInput,
): AppointmentConfirmationBuildResult {
  const { customer } = input;
  if (!customer) return { ok: false, reason: 'NO_CUSTOMER' };
  if (!customer.contact_email_ok) {
    return { ok: false, reason: 'EMAIL_NOT_CONFIRMED' };
  }
  const recipientEmail = customer.email?.trim() ?? '';
  if (recipientEmail === '') return { ok: false, reason: 'EMAIL_MISSING' };
  if (!isPlainEmailAddress(recipientEmail)) {
    return { ok: false, reason: 'EMAIL_INVALID' };
  }
  const documentLocale = resolveCustomerDocumentLanguage(
    { preferred_language: customer.preferred_language ?? null },
    input.tenantDefaultLocale,
  );
  try {
    const draft = renderAppointmentConfirmationEmail({
      recipientEmail,
      senderName: input.sellerName,
      orderNumber: input.orderNumber,
      vehicleLabel: `${input.vehicle.make.trim()} ${input.vehicle.model.trim()}`,
      appointmentLabel: [
        formatAppointmentLabel(input.startAt, input.timeZone, documentLocale),
        ...(input.keyDrop ? [KEY_DROP_LABEL[documentLocale]] : []),
      ].join(' '),
      ...(input.pickupAt
        ? {
            pickupLabel: formatAppointmentLabel(
              input.pickupAt,
              input.timeZone,
              documentLocale,
            ),
          }
        : {}),
      documentLocale,
      greeting: buildEmailGreeting(customer, documentLocale),
    });
    return { ok: true, draft };
  } catch {
    return { ok: false, reason: 'NOT_BUILDABLE' };
  }
}
