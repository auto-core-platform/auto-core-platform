import type { DisplayLanguage } from '../common/i18n/display-language.js';
import { createEmailTranslator } from '../common/i18n/email-i18n.js';
import {
  buildEmailGreeting,
  type SalutationCustomer,
} from '../customer/customer-salutation.js';
import { isSingleLineText } from '../notifications/email/header-text.js';
import type { AppointmentMailDetails } from '../notifications/templates/customer-email-templates.js';
import {
  appointmentCalendarUid,
  buildAppointmentCalendar,
} from './workshop-appointment-calendar.js';

/** What the confirmation and the reschedule mail say about a visit (AUT-4132). Pure. */

const MAX_REASON_LENGTH = 200;

const KEY_DROP_LABEL: Record<DisplayLanguage, string> = {
  de: '(Schlüsselabgabe)',
  en: '(key drop)',
};

export interface AppointmentWorkshop {
  name: string;
  address: string | null;
  phone: string | null;
}

export interface AppointmentVisit {
  orderId: string;
  carWithCustomerSince?: Date | null;
  vehicle: { make: string; model: string; plate?: string | null };
  reportedIssue?: string | null;
  taskTitles?: string[];
  keyDrop?: boolean;
}

type AddressSource = {
  address_street?: string | null;
  address_zip?: string | null;
  address_city?: string | null;
};

/** "Hauptstraße 1, 1010 Wien" of the site, else of the legal entity; null when neither is complete. */
export function workshopAddress(
  site: AddressSource | null | undefined,
  legalEntity: AddressSource | null | undefined,
): string | null {
  for (const source of [site, legalEntity]) {
    const street = source?.address_street?.trim();
    const city = source?.address_city?.trim();
    if (street && city) {
      const town = [source?.address_zip?.trim(), city]
        .filter(Boolean)
        .join(' ');
      return singleLine(`${street}, ${town}`);
    }
  }
  return null;
}

/** "Donnerstag, 14.01.2027, 10:00 Uhr" in the site time zone, so the mail names the time on the customer's clock. */
export function formatAppointmentLabel(
  startAt: Date,
  timeZone: string,
  locale: DisplayLanguage,
  keyDrop = false,
): string {
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'de-AT', {
      timeZone,
      ...options,
    }).format(startAt);
  const day = format({ weekday: 'long' });
  const date = format({ day: '2-digit', month: '2-digit', year: 'numeric' });
  const time = format({ hour: '2-digit', minute: '2-digit' });
  const clock = locale === 'en' ? time : `${time} Uhr`;
  const label = `${day}, ${date}, ${clock}`;
  return keyDrop ? `${label} ${KEY_DROP_LABEL[locale]}` : label;
}

/** The reported issue, else the planned work (the appointment type is kept as a task). */
export function appointmentReason(
  visit: Pick<AppointmentVisit, 'reportedIssue' | 'taskTitles'>,
): string | null {
  const reason =
    singleLine(visit.reportedIssue) ?? singleLine(visit.taskTitles?.join(', '));
  if (!reason || reason.length <= MAX_REASON_LENGTH) return reason;
  return `${reason.slice(0, MAX_REASON_LENGTH - 1).trimEnd()}…`;
}

export function appointmentDetails(
  visit: AppointmentVisit,
  workshop: AppointmentWorkshop,
): AppointmentMailDetails {
  return {
    vehicleLabel: `${visit.vehicle.make.trim()} ${visit.vehicle.model.trim()}`,
    plate: singleLine(visit.vehicle.plate),
    reason: appointmentReason(visit),
    address: workshop.address,
    phone: singleLine(workshop.phone),
  };
}

export function appointmentCalendar(input: {
  visit: AppointmentVisit;
  workshop: AppointmentWorkshop;
  startAt: Date;
  locale: DisplayLanguage;
  now: Date;
}): string {
  const details = appointmentDetails(input.visit, input.workshop);
  const t = createEmailTranslator(input.locale);
  const vehicle = [details.vehicleLabel, details.plate]
    .filter(Boolean)
    .join(', ');
  return buildAppointmentCalendar({
    uid: appointmentCalendarUid(
      input.visit.orderId,
      input.visit.carWithCustomerSince,
    ),
    startAt: input.startAt,
    summary: t('customer.appointmentDetails.calendarTitle', {
      workshop: input.workshop.name,
      vehicle,
    }),
    location: details.address,
    description:
      [
        details.reason,
        details.phone &&
          t('customer.appointmentDetails.phone', { phone: details.phone }),
      ]
        .filter(Boolean)
        .join('\n') || null,
    now: input.now,
  });
}

/**
 * The salutation form when the customer record has one, else "Guten Tag Max Muster": a known name is never met with
 * "Damen und Herren". Companies keep the neutral form (undefined lets the template choose it).
 */
export function appointmentGreeting(
  customer: Partial<SalutationCustomer>,
  language: DisplayLanguage,
): string | undefined {
  const greeting = buildEmailGreeting(customer, language);
  const neutral = buildEmailGreeting(
    { type: 'COMPANY', first_name: '', last_name: '' },
    language,
  );
  if (customer.type === 'COMPANY' || customer.salutation === 'COMPANY') {
    return greeting;
  }
  if (greeting !== undefined && greeting !== neutral) return greeting;
  const name = singleLine(
    `${customer.first_name ?? ''} ${customer.last_name ?? ''}`,
  );
  if (!name) return greeting;
  return `${language === 'en' ? 'Dear' : 'Guten Tag'} ${name}`;
}

/** Free text on one line; null when blank or when it still holds a character a mail refuses. */
function singleLine(value: string | null | undefined): string | null {
  const text = value?.replace(/\s+/g, ' ').trim() ?? '';
  return text !== '' && isSingleLineText(text) ? text : null;
}
