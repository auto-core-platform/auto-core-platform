import type { DisplayLanguage } from '../common/i18n/display-language.js';
import { createEmailTranslator } from '../common/i18n/email-i18n.js';
import { isPlainEmailAddress } from '../notifications/email/email-address.js';
import { isSingleLineText } from '../notifications/email/header-text.js';
import type { EmailDraft } from '../notifications/notification-outbox.email-columns.js';

export const ONLINE_BOOKING_EMAIL_TEMPLATE_VERSION = 1;

export const ONLINE_BOOKING_EMAIL_TEMPLATE_IDS = {
  accepted: 'online_booking.accepted',
  rejected: 'online_booking.rejected',
  cancelled: 'online_booking.cancelled',
  otp: 'online_booking.otp',
} as const;

/** Why a request got the notice (ADR-0041 §8). Staff choose the first four; the other two come from the system. */
export const ONLINE_BOOKING_REJECTION_REASONS = [
  'NO_CAPACITY',
  'SERVICE_NOT_OFFERED',
  'CONTACT_US',
  'OTHER',
  'EXPIRED',
  'ONLINE_BOOKING_DISABLED',
] as const;

export type OnlineBookingRejectionReason =
  (typeof ONLINE_BOOKING_REJECTION_REASONS)[number];

type WorkshopFacts = {
  /** Display name of the workshop, used in the text and as sender. */
  name: string;
  address: string | null;
  phone: string | null;
  replyToEmail: string | null;
};

export type OnlineBookingAcceptedEmailInput = {
  recipientEmail: string;
  locale: DisplayLanguage;
  workshop: WorkshopFacts;
  appointmentTypeName: string;
  /** `null`: the request was added to an existing order without a (future) appointment; the mail names no time. */
  startAt: Date | null;
  timeZone: string;
};

export type OnlineBookingRejectedEmailInput = {
  recipientEmail: string;
  locale: DisplayLanguage;
  workshop: WorkshopFacts;
  reason: OnlineBookingRejectionReason;
  /** Staff message to the customer (AUT-1888); trimmed, single block. */
  note?: string;
};

export type OnlineBookingCancelledEmailInput = {
  recipientEmail: string;
  locale: DisplayLanguage;
  workshop: WorkshopFacts;
  appointmentTypeName: string;
  startAt: Date;
  timeZone: string;
  /** Staff message to the customer (AUT-3784). */
  note?: string;
};

export type OnlineBookingOtpEmailInput = {
  recipientEmail: string;
  locale: DisplayLanguage;
  workshop: WorkshopFacts;
  code: string;
  validityMinutes: number;
};

function singleLine(name: string, value: string): string {
  const trimmed = value.trim();
  if (trimmed === '' || !isSingleLineText(trimmed)) {
    throw new Error(`Online booking email field ${name} must be a single line`);
  }
  return trimmed;
}

function formatWhen(
  locale: DisplayLanguage,
  startAt: Date,
  timeZone: string,
): string {
  if (Number.isNaN(startAt.getTime())) {
    throw new Error('Online booking email field startAt must be a valid date');
  }
  return new Intl.DateTimeFormat(locale === 'de' ? 'de-AT' : 'en-GB', {
    timeZone,
    dateStyle: 'full',
    timeStyle: 'short',
  }).format(startAt);
}

function assemble(
  input: {
    recipientEmail: string;
    locale: DisplayLanguage;
    workshop: WorkshopFacts;
  },
  templateId: string,
  subject: string,
  paragraphs: string[],
): EmailDraft {
  const t = createEmailTranslator(input.locale);
  const senderName = singleLine('workshop', input.workshop.name);
  const replyTo = input.workshop.replyToEmail?.trim() || null;
  return {
    recipientEmail: input.recipientEmail,
    senderName,
    replyToEmail: replyTo && isPlainEmailAddress(replyTo) ? replyTo : null,
    subject,
    text: [
      `${t('shared.defaultGreeting')},`,
      ...paragraphs,
      `${t('shared.closing')}\n${senderName}`,
    ].join('\n\n'),
    templateId,
    templateVersion: ONLINE_BOOKING_EMAIL_TEMPLATE_VERSION,
    documentLocale: input.locale,
  };
}

/** Appointment facts only: workshop, time, type, contact. No prices, no marketing, no links. */
export function renderOnlineBookingAcceptedEmail(
  input: OnlineBookingAcceptedEmailInput,
): EmailDraft {
  const t = createEmailTranslator(input.locale);
  const workshop = singleLine('workshop', input.workshop.name);
  const when = input.startAt
    ? formatWhen(input.locale, input.startAt, input.timeZone)
    : null;
  const facts = [
    ...(when ? [t('onlineBooking.accepted.when', { when })] : []),
    t('onlineBooking.accepted.type', {
      type: singleLine('appointmentType', input.appointmentTypeName),
    }),
    ...(input.workshop.address
      ? [
          t('onlineBooking.accepted.place', {
            address: singleLine('address', input.workshop.address),
          }),
        ]
      : []),
    ...(input.workshop.phone
      ? [
          t('onlineBooking.accepted.phone', {
            phone: singleLine('phone', input.workshop.phone),
          }),
        ]
      : []),
  ];
  return assemble(
    input,
    ONLINE_BOOKING_EMAIL_TEMPLATE_IDS.accepted,
    when
      ? t('onlineBooking.accepted.subject', { when })
      : t('onlineBooking.accepted.addedSubject', { workshop }),
    [
      when
        ? t('onlineBooking.accepted.intro', { workshop })
        : t('onlineBooking.accepted.addedIntro', { workshop }),
      facts.join('\n'),
      t('onlineBooking.accepted.cancel'),
      ...(when ? [t('onlineBooking.accepted.note')] : []),
    ],
  );
}

/** Neutral text per reason, plus the optional staff note (AUT-1888). */
export function renderOnlineBookingRejectedEmail(
  input: OnlineBookingRejectedEmailInput,
): EmailDraft {
  const t = createEmailTranslator(input.locale);
  const workshop = singleLine('workshop', input.workshop.name);
  const phone = input.workshop.phone?.trim();
  const note = input.note?.trim();
  return assemble(
    input,
    ONLINE_BOOKING_EMAIL_TEMPLATE_IDS.rejected,
    t('onlineBooking.rejected.subject', { workshop }),
    [
      t('onlineBooking.rejected.intro'),
      t(`onlineBooking.rejected.reason.${input.reason}`),
      ...(note ? [note] : []),
      phone
        ? t('onlineBooking.rejected.contact', {
            phone: singleLine('phone', phone),
          })
        : t('onlineBooking.rejected.contactNoPhone'),
    ],
  );
}

/** The workshop cancelled a confirmed appointment (AUT-3784). No prices, no marketing, no links. */
export function renderOnlineBookingCancelledEmail(
  input: OnlineBookingCancelledEmailInput,
): EmailDraft {
  const t = createEmailTranslator(input.locale);
  const workshop = singleLine('workshop', input.workshop.name);
  const when = formatWhen(input.locale, input.startAt, input.timeZone);
  const phone = input.workshop.phone?.trim();
  const note = input.note?.trim();
  return assemble(
    input,
    ONLINE_BOOKING_EMAIL_TEMPLATE_IDS.cancelled,
    t('onlineBooking.cancelled.subject', { when }),
    [
      t('onlineBooking.cancelled.intro', { workshop }),
      [
        t('onlineBooking.accepted.when', { when }),
        t('onlineBooking.accepted.type', {
          type: singleLine('appointmentType', input.appointmentTypeName),
        }),
      ].join('\n'),
      ...(note ? [note] : []),
      phone
        ? t('onlineBooking.rejected.contact', {
            phone: singleLine('phone', phone),
          })
        : t('onlineBooking.rejected.contactNoPhone'),
    ],
  );
}

/** The code, its validity and the workshop name and contact (address, phone) only. No marketing, no links; the code stays out of logs and payload. */
export function renderOnlineBookingOtpEmail(
  input: OnlineBookingOtpEmailInput,
): EmailDraft {
  if (!/^\d{6}$/.test(input.code)) {
    throw new Error('Online booking email field code must be six digits');
  }
  const t = createEmailTranslator(input.locale);
  const workshop = singleLine('workshop', input.workshop.name);
  const address = input.workshop.address?.trim();
  const phone = input.workshop.phone?.trim();
  const contact = [
    ...(address
      ? [
          t('onlineBooking.accepted.place', {
            address: singleLine('address', address),
          }),
        ]
      : []),
    ...(phone
      ? [
          t('onlineBooking.accepted.phone', {
            phone: singleLine('phone', phone),
          }),
        ]
      : []),
  ];
  return assemble(
    input,
    ONLINE_BOOKING_EMAIL_TEMPLATE_IDS.otp,
    t('onlineBooking.otp.subject', { workshop }),
    [
      t('onlineBooking.otp.intro', { workshop }),
      t('onlineBooking.otp.code', { code: input.code }),
      t('onlineBooking.otp.validity', { minutes: input.validityMinutes }),
      t('onlineBooking.otp.ignore'),
      ...(contact.length > 0 ? [contact.join('\n')] : []),
    ],
  );
}
