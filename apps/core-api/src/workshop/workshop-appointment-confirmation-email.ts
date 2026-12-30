import type { DisplayLanguage } from '../common/i18n/display-language.js';
import { resolveCustomerDocumentLanguage } from '../common/i18n/customer-document-language.js';
import type { SalutationCustomer } from '../customer/customer-salutation.js';
import { isPlainEmailAddress } from '../notifications/email/email-address.js';
import type { EmailDraft } from '../notifications/notification-outbox.email-columns.js';
import { renderAppointmentConfirmationEmail } from '../notifications/templates/customer-email-templates.js';
import {
  appointmentCalendar,
  appointmentDetails,
  appointmentGreeting,
  formatAppointmentLabel,
  type AppointmentVisit,
  type AppointmentWorkshop,
} from './workshop-appointment-mail.js';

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
  visit: AppointmentVisit;
  workshop: AppointmentWorkshop;
  orderNumber: string;
  /** The time the customer brings the car (AUT-4622). */
  startAt: Date;
  /** Promised pickup (AUT-4130); left out of the mail without one. */
  pickupAt?: Date | null;
  timeZone: string;
  tenantDefaultLocale: DisplayLanguage;
  now?: Date;
}

export type AppointmentConfirmationBuildResult =
  | { ok: true; draft: EmailDraft }
  | { ok: false; reason: AppointmentConfirmationRefusalCode };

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
    const { visit, workshop, startAt } = input;
    const draft = renderAppointmentConfirmationEmail({
      recipientEmail,
      senderName: workshop.name,
      orderNumber: input.orderNumber,
      details: appointmentDetails(visit, workshop),
      appointmentLabel: formatAppointmentLabel(
        startAt,
        input.timeZone,
        documentLocale,
        visit.keyDrop,
      ),
      calendar: appointmentCalendar({
        visit,
        workshop,
        startAt,
        locale: documentLocale,
        now: input.now ?? new Date(),
      }),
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
      greeting: appointmentGreeting(customer, documentLocale),
    });
    return { ok: true, draft };
  } catch {
    return { ok: false, reason: 'NOT_BUILDABLE' };
  }
}
