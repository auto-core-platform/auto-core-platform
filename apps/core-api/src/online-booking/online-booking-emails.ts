import type { DisplayLanguage } from '../common/i18n/display-language.js';
import { createEmailTranslator } from '../common/i18n/email-i18n.js';
import { isPlainEmailAddress } from '../notifications/email/email-address.js';
import { isSingleLineText } from '../notifications/email/header-text.js';
import type { EmailDraft } from '../notifications/notification-outbox.email-columns.js';
import { formatPlate } from '../vehicle/vehicle-plate.util.js';

export const ONLINE_BOOKING_EMAIL_TEMPLATE_VERSION = 1;

export const ONLINE_BOOKING_EMAIL_TEMPLATE_IDS = {
  accepted: 'online_booking.accepted',
  rejected: 'online_booking.rejected',
  cancelled: 'online_booking.cancelled',
  otp: 'online_booking.otp',
  received: 'online_booking.received',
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

/** AUT-3793: what the customer typed into the request, so they can tell which car a mail is about. */
type RequesterFacts = {
  name: string;
  plate: string;
};

/** The request was added to an existing order instead of getting its own appointment. */
export type AttachedOrderTimes = {
  /** The order's future appointment; `null` if it has none. */
  appointmentAt: Date | null;
  /** The time the customer had asked for, which no longer applies. */
  wishAt: Date;
};

export type OnlineBookingAcceptedEmailInput = {
  recipientEmail: string;
  locale: DisplayLanguage;
  workshop: WorkshopFacts;
  customer: RequesterFacts;
  appointmentTypeName: string;
  timeZone: string;
} & (
  | {
      startAt: Date;
      /** AUT-3791: the start the customer asked for, when staff booked another one; subject and text then name both. */
      requestedStartAt?: Date | null;
      attached?: undefined;
    }
  | {
      startAt?: undefined;
      requestedStartAt?: undefined;
      attached: AttachedOrderTimes;
    }
);

export type OnlineBookingRejectedEmailInput = {
  recipientEmail: string;
  locale: DisplayLanguage;
  workshop: WorkshopFacts;
  customer: RequesterFacts;
  appointmentTypeName: string;
  /** The time the customer asked for; `null` if the request has none. */
  requestedAt: Date | null;
  timeZone: string;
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

export type OnlineBookingReceivedEmailInput = {
  recipientEmail: string;
  locale: DisplayLanguage;
  workshop: WorkshopFacts;
  customer: RequesterFacts;
  appointmentTypeName: string;
  /** The time the customer chose; it is held, not confirmed. */
  requestedAt: Date;
  /** The workshop answers by then, otherwise the hold expires. */
  answerBy: Date;
  timeZone: string;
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

/** Free text from the public form: line breaks and invisible characters become spaces (AUT-3793). */
function typedText(value: string): string {
  return Array.from(value, (char) => (isSingleLineText(char) ? char : ' '))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

function greetingFor(locale: DisplayLanguage, name: string): string {
  const t = createEmailTranslator(locale);
  const shown = typedText(name);
  return shown
    ? t('onlineBooking.greeting', { name: shown })
    : t('shared.defaultGreeting');
}

function plateLines(locale: DisplayLanguage, plate: string): string[] {
  const t = createEmailTranslator(locale);
  const shown = formatPlate(typedText(plate));
  return shown ? [t('onlineBooking.plate', { plate: shown })] : [];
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
  customerName?: string,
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
      `${greetingFor(input.locale, customerName ?? '')},`,
      ...paragraphs,
      `${t('shared.closing')}\n${senderName}`,
    ].join('\n\n'),
    templateId,
    templateVersion: ONLINE_BOOKING_EMAIL_TEMPLATE_VERSION,
    documentLocale: input.locale,
  };
}

/** AUT-3791: a start other than the requested one is named as such in subject and text. */
function acceptedHeadline(
  input: OnlineBookingAcceptedEmailInput,
  workshop: string,
  when: string,
): { subject: string; intro: string } {
  const t = createEmailTranslator(input.locale);
  if (!input.requestedStartAt) {
    return {
      subject: t('onlineBooking.accepted.subject', { when }),
      intro: t('onlineBooking.accepted.intro', { workshop }),
    };
  }
  const requested = formatWhen(
    input.locale,
    input.requestedStartAt,
    input.timeZone,
  );
  return {
    subject: t('onlineBooking.accepted.movedSubject', { when, requested }),
    intro: t('onlineBooking.accepted.movedIntro', {
      workshop,
      when,
      requested,
    }),
  };
}

function contactLines(workshop: WorkshopFacts, locale: DisplayLanguage) {
  const t = createEmailTranslator(locale);
  const address = workshop.address?.trim();
  const phone = workshop.phone?.trim();
  return [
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
}

/** Appointment facts only: workshop, time, type, contact. No prices, no marketing, no links. */
export function renderOnlineBookingAcceptedEmail(
  input: OnlineBookingAcceptedEmailInput,
): EmailDraft {
  if (input.attached) return renderAttachedEmail(input, input.attached);
  const t = createEmailTranslator(input.locale);
  const workshop = singleLine('workshop', input.workshop.name);
  const when = formatWhen(input.locale, input.startAt, input.timeZone);
  const facts = [
    t('onlineBooking.accepted.when', { when }),
    t('onlineBooking.accepted.type', {
      type: singleLine('appointmentType', input.appointmentTypeName),
    }),
    ...plateLines(input.locale, input.customer.plate),
    ...contactLines(input.workshop, input.locale),
  ];
  const { subject, intro } = acceptedHeadline(input, workshop, when);
  return assemble(
    input,
    ONLINE_BOOKING_EMAIL_TEMPLATE_IDS.accepted,
    subject,
    [
      intro,
      facts.join('\n'),
      t('onlineBooking.accepted.cancel'),
      t('onlineBooking.accepted.note'),
    ],
    input.customer.name,
  );
}

/**
 * AUT-3777: not an appointment confirmation. Names the order's appointment (if any), the type and the wished time
 * that is dropped.
 */
function renderAttachedEmail(
  input: OnlineBookingAcceptedEmailInput,
  { appointmentAt, wishAt }: AttachedOrderTimes,
): EmailDraft {
  const t = createEmailTranslator(input.locale);
  const workshop = singleLine('workshop', input.workshop.name);
  const type = singleLine('appointmentType', input.appointmentTypeName);
  const format = (date: Date) => formatWhen(input.locale, date, input.timeZone);
  const intro = appointmentAt
    ? t('onlineBooking.accepted.addedToAppointment', {
        type,
        when: format(appointmentAt),
      })
    : t('onlineBooking.accepted.addedIntro', { workshop });
  // The order's appointment can be the very time the customer asked for: then nothing is dropped.
  const dropped = appointmentAt?.getTime() !== wishAt.getTime();
  const facts = [
    ...(appointmentAt ? [] : [t('onlineBooking.accepted.type', { type })]),
    ...plateLines(input.locale, input.customer.plate),
    ...contactLines(input.workshop, input.locale),
  ];
  return assemble(
    input,
    ONLINE_BOOKING_EMAIL_TEMPLATE_IDS.accepted,
    t('onlineBooking.accepted.addedSubject', { workshop }),
    [
      [
        intro,
        ...(dropped
          ? [t('onlineBooking.accepted.wishDropped', { when: format(wishAt) })]
          : []),
      ].join(' '),
      ...(facts.length > 0 ? [facts.join('\n')] : []),
      t('onlineBooking.accepted.cancel'),
    ],
    input.customer.name,
  );
}

/**
 * AUT-3793: which request was declined or ran out. The switch-off notice is one mail for all of a customer's
 * requests, so it names none of them.
 */
function declinedFacts(input: OnlineBookingRejectedEmailInput): string[] {
  if (input.reason === 'ONLINE_BOOKING_DISABLED') return [];
  const t = createEmailTranslator(input.locale);
  const { requestedAt, locale, timeZone } = input;
  return [
    [
      ...(requestedAt
        ? [
            t('onlineBooking.rejected.when', {
              when: formatWhen(locale, requestedAt, timeZone),
            }),
          ]
        : []),
      t('onlineBooking.accepted.type', {
        type: singleLine('appointmentType', input.appointmentTypeName),
      }),
      ...plateLines(locale, input.customer.plate),
    ].join('\n'),
  ];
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
      ...declinedFacts(input),
      t(`onlineBooking.rejected.reason.${input.reason}`),
      ...(note ? [note] : []),
      phone
        ? t('onlineBooking.rejected.contact', {
            phone: singleLine('phone', phone),
          })
        : t('onlineBooking.rejected.contactNoPhone'),
    ],
    input.customer.name,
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

/** AUT-3803: proof that the request arrived. Says that it is not confirmed and by when the workshop answers. */
export function renderOnlineBookingReceivedEmail(
  input: OnlineBookingReceivedEmailInput,
): EmailDraft {
  const t = createEmailTranslator(input.locale);
  const workshop = singleLine('workshop', input.workshop.name);
  const format = (date: Date) => formatWhen(input.locale, date, input.timeZone);
  const when = format(input.requestedAt);
  const facts = [
    t('onlineBooking.rejected.when', { when }),
    t('onlineBooking.accepted.type', {
      type: singleLine('appointmentType', input.appointmentTypeName),
    }),
    ...plateLines(input.locale, input.customer.plate),
    ...contactLines(input.workshop, input.locale),
  ];
  return assemble(
    input,
    ONLINE_BOOKING_EMAIL_TEMPLATE_IDS.received,
    t('onlineBooking.received.subject', { when }),
    [
      t('onlineBooking.received.intro', { workshop }),
      facts.join('\n'),
      t('onlineBooking.received.hearBy', { when: format(input.answerBy) }),
      t('onlineBooking.accepted.cancel'),
    ],
    input.customer.name,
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
  const contact = contactLines(input.workshop, input.locale);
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
