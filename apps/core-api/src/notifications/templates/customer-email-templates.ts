import type { DisplayLanguage } from '../../common/i18n/display-language.js';
import { DEFAULT_DISPLAY_LANGUAGE } from '../../common/i18n/display-language.js';
import { createEmailTranslator } from '../../common/i18n/email-i18n.js';
import type { EmailDraft } from '../notification-outbox.email-columns.js';
import { isSingleLineText } from '../email/header-text.js';
import {
  formatWorkshopEstimateDate,
  formatWorkshopEstimateValidUntil,
} from '../../workshop/workshop-estimate-snapshot.js';

/**
 * Customer messages in the formal Sie form (ADR-0025 section 6, AUT-360 D16: transactional).
 *
 * The wording is a draft until the lawyer signs it off (AUT-360 D19 and D23). Phase 3 only renders the
 * drafts; nothing sends them. Phase 4 wires the estimate send behind CUSTOMER_ESTIMATE_SEND_ENABLED.
 */

export const CUSTOMER_TEMPLATE_VERSION = 1;

export const CUSTOMER_TEMPLATE_IDS = {
  estimateSent: 'customer.estimate_sent',
  estimateApprovalConfirmed: 'customer.estimate_approval_confirmed',
  estimateSignatureLink: 'customer.estimate_signature_link',
  orderReady: 'customer.order_ready',
  salesPickupReady: 'customer.sales_pickup_ready',
  tyreSwapReminder: 'customer.tyre_swap_reminder',
  tyreDisposalConfirmation: 'customer.tyre_disposal_confirmation',
  appointmentRescheduled: 'customer.appointment_rescheduled',
  appointmentCancelled: 'customer.appointment_cancelled',
  pickupDelayed: 'customer.pickup_delayed',
  appointmentConfirmation: 'customer.appointment_confirmation',
  privacyDeclarationSignatureLink:
    'customer.privacy_declaration_signature_link',
  withdrawalReceipt: 'customer.withdrawal_receipt',
} as const;

/** The recipient and sender details every customer message shares. */
export interface CustomerMessageContext {
  recipientEmail: string;
  /** The workshop's display name, used in the sign-off. */
  senderName: string;
  replyToEmail?: string | null;
  /** A salutation such as "Sehr geehrte Frau Muster", without the comma. Defaults to the neutral form. */
  greeting?: string | null;
  /** AUT-588 customer document language for the message body. */
  documentLocale?: DisplayLanguage;
}

/** A revised estimate (version 2 or later) that replaces an earlier sent version. */
export interface EstimateRevision {
  version: number;
  replacesVersion: number;
  /** When the replaced version was sent. */
  replacesSentAt: Date;
  /** The new gross total as a decimal string, e.g. "456.00". */
  totalGross: string;
}

export interface EstimateSentInput extends CustomerMessageContext {
  estimateNumber: string;
  /** Set for a revised version; the email then says what it replaces and the new amount. */
  revision?: EstimateRevision | null;
  vehicleLabel: string;
  /**
   * The link where the customer views and approves the estimate (the phase 4 public route). The message
   * has no attachment (ADR-0025 section 6), so the body points at this link.
   */
  approvalUrl: string;
  /** The instant the estimate expires (valid_until). */
  validUntil: Date;
  /** AUT-3887: the workshop's phone; without one the message has no call line. */
  workshopPhone?: string | null;
}

export interface EstimateSignatureLinkInput extends CustomerMessageContext {
  estimateNumber: string;
  vehicleLabel: string;
  /** The autosign signing link (a bearer capability): it goes into the body and nowhere else. */
  signingUrl: string;
  validUntil: Date;
  /** A reminder says that the signature is still pending. */
  reminder?: boolean;
}

export interface EstimateApprovalConfirmedInput extends CustomerMessageContext {
  estimateNumber: string;
  version: number;
  /** The approved gross total as a decimal string. */
  totalGross: string;
  /** The instant the customer's approval was recorded. */
  approvedAt: Date;
  /** AUT-4239: a remote order. The texts are already in the order the customer reads them. */
  distanceContract?: {
    texts: ReadonlyArray<{
      information: readonly string[];
      instruction: readonly string[];
      modelForm: readonly string[];
      earlyStartConsent: string;
    }>;
    earlyStartRequested: boolean;
  };
}

export interface WithdrawalReceiptInput extends CustomerMessageContext {
  orderNumber: string;
  plate: string | null;
  receivedAt: Date;
}

export interface PickupDelayedInput extends CustomerMessageContext {
  orderNumber: string;
  vehicleLabel: string;
  /** The new promised pickup time. */
  pickupAt: Date;
}

export interface OrderReadyInput extends CustomerMessageContext {
  orderNumber: string;
  vehicleLabel: string;
}

export interface SalesPickupInput extends CustomerMessageContext {
  orderNumber: string;
}

export interface TyreSwapReminderInput extends CustomerMessageContext {
  /** The customer's due sets; one message lists all of them. */
  tyreSets: Array<{ label: string; vehiclePlate: string | null }>;
  /** Online booking page of the site; without it the message offers a phone appointment. */
  bookingUrl: string | null;
}

export interface TyreDisposalConfirmationInput extends CustomerMessageContext {
  tyreSetLabel: string;
  /** Day the customer agreed, as an instant. */
  consentOn: Date;
  /** First day the set may be disposed of. */
  disposalFrom: Date;
  /** Phone and/or e-mail of the workshop; null when the company has none on file. */
  contact: string | null;
}

/** What both appointment mails say about the visit (AUT-4132); a missing value leaves its line out. */
export interface AppointmentMailDetails {
  vehicleLabel: string;
  plate: string | null;
  reason: string | null;
  address: string | null;
  phone: string | null;
}

export interface AppointmentRescheduledInput extends CustomerMessageContext {
  orderNumber: string;
  details: AppointmentMailDetails;
  /** The start the customer was told about, formatted in the site time zone. */
  previousLabel: string;
  /** The start the appointment moved to, formatted the same way. */
  newLabel: string;
  /** The promised pickup, already formatted, when it still holds for the new appointment (AUT-4146). */
  pickupLabel?: string;
  calendar: string;
}

export interface AppointmentCancelledInput extends CustomerMessageContext {
  orderNumber: string;
  details: AppointmentMailDetails;
  /** The cancelled appointment, formatted in the site time zone. */
  appointmentLabel: string;
  /** What the advisor added for the customer. */
  note?: string | null;
}

export interface AppointmentConfirmationInput extends CustomerMessageContext {
  orderNumber: string;
  details: AppointmentMailDetails;
  /** The appointment start, already formatted in the site time zone (AUT-2079). */
  appointmentLabel: string;
  /** Promised pickup, already formatted (AUT-4130). */
  pickupLabel?: string;
  calendar: string;
}

export interface PrivacyDeclarationSignatureLinkInput extends CustomerMessageContext {
  /** The controller (legal entity) whose declaration the customer signs. */
  controllerName: string;
  /** The bearer signing link of autosign (ADR-0049 §3.4); never logged, never stored in the draft body elsewhere. */
  signingUrl: string;
}

function resolveDocumentLocale(input: CustomerMessageContext): DisplayLanguage {
  return input.documentLocale ?? DEFAULT_DISPLAY_LANGUAGE;
}

function formatEuroAmount(amount: string, locale: DisplayLanguage): string {
  const value = Number(amount);
  if (!Number.isFinite(value)) {
    throw new Error('totalGross must be a number');
  }
  return new Intl.NumberFormat(locale === 'en' ? 'en-IE' : 'de-DE', {
    style: 'currency',
    currency: 'EUR',
  }).format(value);
}

export function renderEstimateSentEmail(input: EstimateSentInput): EmailDraft {
  const documentLocale = resolveDocumentLocale(input);
  const t = createEmailTranslator(documentLocale);
  const estimateNumber = requiredText('estimateNumber', input.estimateNumber);
  const vehicleLabel = requiredText('vehicleLabel', input.vehicleLabel);
  const approvalUrl = requiredHttpsUrl('approvalUrl', input.approvalUrl);
  const validUntil = requiredInstant('validUntil', input.validUntil);
  const contactSentence = t('shared.contactSentence');
  const validUntilLabel = formatWorkshopEstimateValidUntil(
    validUntil,
    documentLocale,
  );
  const revision = input.revision ?? null;
  const workshopPhone = input.workshopPhone?.trim();
  const revisionParams =
    revision === null
      ? null
      : {
          version: String(revision.version),
          replacesVersion: String(revision.replacesVersion),
          replacesSentAt: formatWorkshopEstimateDate(
            requiredInstant('replacesSentAt', revision.replacesSentAt),
            documentLocale,
          ),
          totalGross: formatEuroAmount(revision.totalGross, documentLocale),
        };
  return draft(input, CUSTOMER_TEMPLATE_IDS.estimateSent, documentLocale, {
    subject:
      revisionParams === null
        ? t('customer.estimateSent.subject', { estimateNumber })
        : t('customer.estimateSent.revisedSubject', {
            estimateNumber,
            ...revisionParams,
          }),
    paragraphs: [
      revisionParams === null
        ? t('customer.estimateSent.intro', { vehicleLabel, estimateNumber })
        : t('customer.estimateSent.revisedIntro', {
            vehicleLabel,
            estimateNumber,
            ...revisionParams,
          }),
      t(
        revisionParams === null
          ? 'customer.estimateSent.link'
          : 'customer.estimateSent.revisedLink',
        { approvalUrl },
      ),
      t('customer.estimateSent.validity', {
        validUntil: validUntilLabel,
        contactSentence,
      }),
      ...(workshopPhone
        ? [t('customer.estimateSent.call', { phone: workshopPhone })]
        : []),
    ],
  });
}

export function renderEstimateSignatureLinkEmail(
  input: EstimateSignatureLinkInput,
): EmailDraft {
  const documentLocale = resolveDocumentLocale(input);
  const t = createEmailTranslator(documentLocale);
  const estimateNumber = requiredText('estimateNumber', input.estimateNumber);
  const vehicleLabel = requiredText('vehicleLabel', input.vehicleLabel);
  const signingUrl = requiredHttpsUrl('signingUrl', input.signingUrl);
  const validUntil = requiredInstant('validUntil', input.validUntil);
  const reminder = input.reminder === true;
  return draft(
    input,
    CUSTOMER_TEMPLATE_IDS.estimateSignatureLink,
    documentLocale,
    {
      subject: t(
        reminder
          ? 'customer.estimateSignatureLink.reminderSubject'
          : 'customer.estimateSignatureLink.subject',
        { estimateNumber },
      ),
      paragraphs: [
        t(
          reminder
            ? 'customer.estimateSignatureLink.reminderIntro'
            : 'customer.estimateSignatureLink.intro',
          { vehicleLabel, estimateNumber },
        ),
        t('customer.estimateSignatureLink.link', { signingUrl }),
        t('customer.estimateSignatureLink.validity', {
          validUntil: formatWorkshopEstimateValidUntil(
            validUntil,
            documentLocale,
          ),
          contactSentence: t('shared.contactSentence'),
        }),
      ],
    },
  );
}

export function renderEstimateApprovalConfirmedEmail(
  input: EstimateApprovalConfirmedInput,
): EmailDraft {
  const documentLocale = resolveDocumentLocale(input);
  const t = createEmailTranslator(documentLocale);
  const estimateNumber = requiredText('estimateNumber', input.estimateNumber);
  const approvedAt = requiredInstant('approvedAt', input.approvedAt);
  const contactSentence = t('shared.contactSentence');
  const approvedAtLabel = formatWorkshopEstimateValidUntil(
    approvedAt,
    documentLocale,
  );
  const version = String(input.version);
  const totalGross = formatEuroAmount(input.totalGross, documentLocale);
  return draft(
    input,
    CUSTOMER_TEMPLATE_IDS.estimateApprovalConfirmed,
    documentLocale,
    {
      subject: t('customer.estimateApprovalConfirmed.subject', {
        estimateNumber,
      }),
      paragraphs: [
        t('customer.estimateApprovalConfirmed.thanks', {
          estimateNumber,
          version,
          totalGross,
          approvedAt: approvedAtLabel,
        }),
        t('customer.estimateApprovalConfirmed.confirm', { contactSentence }),
        ...distanceContractParagraphs(t, input.distanceContract),
      ],
    },
  );
}

/** AUT-4239: the texts of the annex are appended as they are, never through interpolation. */
function distanceContractParagraphs(
  t: ReturnType<typeof createEmailTranslator>,
  contract: EstimateApprovalConfirmedInput['distanceContract'],
): string[] {
  if (!contract) {
    return [];
  }
  return [
    ...contract.texts.flatMap((texts) => [
      ...texts.information,
      ...texts.instruction,
      ...texts.modelForm,
    ]),
    ...(contract.earlyStartRequested
      ? [
          t('customer.estimateApprovalConfirmed.earlyStartRequested'),
          contract.texts[0].earlyStartConsent,
        ]
      : [t('customer.estimateApprovalConfirmed.earlyStartNotRequested')]),
  ];
}

export function renderWithdrawalReceiptEmail(
  input: WithdrawalReceiptInput,
): EmailDraft {
  const documentLocale = resolveDocumentLocale(input);
  const t = createEmailTranslator(documentLocale);
  const orderNumber = requiredText('orderNumber', input.orderNumber);
  const receivedAt = formatWorkshopEstimateValidUntil(
    requiredInstant('receivedAt', input.receivedAt),
    documentLocale,
  );
  const plate = input.plate?.trim();
  return draft(input, CUSTOMER_TEMPLATE_IDS.withdrawalReceipt, documentLocale, {
    subject: t('customer.withdrawalReceipt.subject', { orderNumber }),
    paragraphs: [
      t('customer.withdrawalReceipt.received', {
        order: plate ? `${orderNumber}, ${plate}` : orderNumber,
        receivedAt,
      }),
      t('customer.withdrawalReceipt.next'),
    ],
  });
}

export function renderOrderReadyEmail(input: OrderReadyInput): EmailDraft {
  const documentLocale = resolveDocumentLocale(input);
  const t = createEmailTranslator(documentLocale);
  const orderNumber = requiredText('orderNumber', input.orderNumber);
  const vehicleLabel = requiredText('vehicleLabel', input.vehicleLabel);
  const contactSentence = t('shared.contactSentence');
  return draft(input, CUSTOMER_TEMPLATE_IDS.orderReady, documentLocale, {
    subject: t('customer.orderReady.subject', { orderNumber }),
    paragraphs: [
      t('customer.orderReady.body', { vehicleLabel }),
      contactSentence,
      t('customer.orderReady.footer', { orderNumber }),
    ],
  });
}

export function renderSalesPickupEmail(input: SalesPickupInput): EmailDraft {
  const documentLocale = resolveDocumentLocale(input);
  const t = createEmailTranslator(documentLocale);
  const orderNumber = requiredText('orderNumber', input.orderNumber);
  return draft(input, CUSTOMER_TEMPLATE_IDS.salesPickupReady, documentLocale, {
    subject: t('customer.salesPickup.subject', { orderNumber }),
    paragraphs: [
      t('customer.salesPickup.body', { orderNumber }),
      t('shared.contactSentence'),
    ],
  });
}

export function renderTyreSwapReminderEmail(
  input: TyreSwapReminderInput,
): EmailDraft {
  const documentLocale = resolveDocumentLocale(input);
  const t = createEmailTranslator(documentLocale);
  const bookingUrl = input.bookingUrl
    ? requiredBookingUrl('bookingUrl', input.bookingUrl)
    : null;
  const { subject, body } = tyreSwapReminderSetCopy(t, input.tyreSets);
  return draft(input, CUSTOMER_TEMPLATE_IDS.tyreSwapReminder, documentLocale, {
    subject,
    paragraphs: [
      body,
      bookingUrl
        ? t('customer.tyreSwapReminder.booking', { bookingUrl })
        : t('customer.tyreSwapReminder.call', {
            contactSentence: t('shared.contactSentence'),
          }),
    ],
  });
}

export function renderTyreDisposalConfirmationEmail(
  input: TyreDisposalConfirmationInput,
): EmailDraft {
  const documentLocale = resolveDocumentLocale(input);
  const t = createEmailTranslator(documentLocale);
  const setLabel = requiredText('tyreSetLabel', input.tyreSetLabel);
  const contact = input.contact?.trim() ?? '';
  return draft(
    input,
    CUSTOMER_TEMPLATE_IDS.tyreDisposalConfirmation,
    documentLocale,
    {
      subject: t('customer.tyreDisposalConfirmation.subject', { setLabel }),
      paragraphs: [
        t('customer.tyreDisposalConfirmation.body', {
          setLabel,
          consentDate: formatWorkshopEstimateDate(
            requiredInstant('consentOn', input.consentOn),
          ),
          disposalDate: formatWorkshopEstimateDate(
            requiredInstant('disposalFrom', input.disposalFrom),
          ),
        }),
        contact === ''
          ? t('customer.tyreDisposalConfirmation.objectWithoutContact')
          : t('customer.tyreDisposalConfirmation.object', { contact }),
      ],
    },
  );
}

/** Subject and opening paragraph: a sentence for one set, a list for several. */
function tyreSwapReminderSetCopy(
  t: ReturnType<typeof createEmailTranslator>,
  tyreSets: TyreSwapReminderInput['tyreSets'],
): { subject: string; body: string } {
  const sets = tyreSets.map((set) => {
    const setLabel = requiredText('tyreSetLabel', set.label);
    const plate = set.vehiclePlate?.trim() ?? '';
    return {
      setLabel,
      plate: plate === '' ? null : requiredText('vehiclePlate', plate),
    };
  });
  if (sets.length === 1) {
    const [{ setLabel, plate }] = sets;
    return {
      subject: t('customer.tyreSwapReminder.subject', { setLabel }),
      body:
        plate === null
          ? t('customer.tyreSwapReminder.bodyNoPlate', { setLabel })
          : t('customer.tyreSwapReminder.body', { setLabel, plate }),
    };
  }
  const lines = sets.map(({ setLabel, plate }) =>
    plate === null
      ? t('customer.tyreSwapReminder.setLineNoPlate', { setLabel })
      : t('customer.tyreSwapReminder.setLine', { setLabel, plate }),
  );
  return {
    subject: t('customer.tyreSwapReminder.subjectMany', {
      setCount: sets.length,
    }),
    body: [t('customer.tyreSwapReminder.bodyMany'), ...lines].join('\n'),
  };
}

/** The booking page link: an absolute http(s) URL without credentials or spaces (http only for local setups). */
function requiredBookingUrl(name: string, value: string): string {
  const message = `Customer message field ${name} must be an absolute http(s) URL without spaces or credentials`;
  if (/\s/.test(value) || !isSingleLineText(value)) {
    throw new Error(message);
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(message);
  }
  if (
    (url.protocol !== 'https:' && url.protocol !== 'http:') ||
    url.username !== '' ||
    url.password !== ''
  ) {
    throw new Error(message);
  }
  return url.href;
}

export function renderPrivacyDeclarationSignatureLinkEmail(
  input: PrivacyDeclarationSignatureLinkInput,
): EmailDraft {
  const documentLocale = resolveDocumentLocale(input);
  const t = createEmailTranslator(documentLocale);
  const controllerName = requiredText('controllerName', input.controllerName);
  const signingUrl = requiredHttpsUrl('signingUrl', input.signingUrl);
  return draft(
    input,
    CUSTOMER_TEMPLATE_IDS.privacyDeclarationSignatureLink,
    documentLocale,
    {
      subject: t('customer.privacyDeclarationSignatureLink.subject', {
        controllerName,
      }),
      paragraphs: [
        t('customer.privacyDeclarationSignatureLink.intro', {
          controllerName,
        }),
        t('customer.privacyDeclarationSignatureLink.link', { signingUrl }),
        t('customer.privacyDeclarationSignatureLink.note', {
          contactSentence: t('shared.contactSentence'),
        }),
      ],
    },
  );
}

export function renderAppointmentRescheduledEmail(
  input: AppointmentRescheduledInput,
): EmailDraft {
  const documentLocale = resolveDocumentLocale(input);
  const t = createEmailTranslator(documentLocale);
  const orderNumber = requiredText('orderNumber', input.orderNumber);
  const previousStart = requiredText('previousLabel', input.previousLabel);
  const newStart = requiredText('newLabel', input.newLabel);
  const contactSentence = t('shared.contactSentence');
  return {
    ...draft(
      input,
      CUSTOMER_TEMPLATE_IDS.appointmentRescheduled,
      documentLocale,
      {
        subject: t('customer.appointmentRescheduled.subject', { orderNumber }),
        paragraphs: [
          t('customer.appointmentRescheduled.body'),
          appointmentBlock(t, input.details, [
            t('customer.appointmentDetails.previous', { value: previousStart }),
            t('customer.appointmentDetails.new', { value: newStart }),
            ...pickupLines(t, input.pickupLabel),
          ]),
          ...workshopBlock(t, input),
          t('customer.appointmentDetails.calendar'),
          t('customer.appointmentRescheduled.footer', { contactSentence }),
        ],
      },
    ),
    calendar: input.calendar,
  };
}

/** The workshop or the customer called off a planned appointment (AUT-4148). No calendar, no links. */
export function renderAppointmentCancelledEmail(
  input: AppointmentCancelledInput,
): EmailDraft {
  const documentLocale = resolveDocumentLocale(input);
  const t = createEmailTranslator(documentLocale);
  const orderNumber = requiredText('orderNumber', input.orderNumber);
  const appointment = requiredText('appointmentLabel', input.appointmentLabel);
  const contactSentence = t('shared.contactSentence');
  const note = input.note?.trim();
  return draft(
    input,
    CUSTOMER_TEMPLATE_IDS.appointmentCancelled,
    documentLocale,
    {
      subject: t('customer.appointmentCancelled.subject', { orderNumber }),
      paragraphs: [
        t('customer.appointmentCancelled.body'),
        appointmentBlock(t, input.details, [
          t('customer.appointmentDetails.appointment', { value: appointment }),
        ]),
        ...(note ? [note] : []),
        ...workshopBlock(t, input),
        t('customer.appointmentCancelled.footer', { contactSentence }),
      ],
    },
  );
}

/** "Abholung zugesagt: …" when there is a promise to name. */
function pickupLines(
  t: ReturnType<typeof createEmailTranslator>,
  pickupLabel: string | undefined,
): string[] {
  if (!pickupLabel) return [];
  return [
    t('customer.appointmentConfirmation.pickup', {
      pickup: requiredText('pickupLabel', pickupLabel),
    }),
  ];
}

/** The time(s), vehicle, plate and reason, one per line. */
function appointmentBlock(
  t: ReturnType<typeof createEmailTranslator>,
  details: AppointmentMailDetails,
  timeLines: string[],
): string {
  const line = (key: 'vehicle' | 'plate' | 'reason', value: string | null) =>
    value === null ? [] : [t(`customer.appointmentDetails.${key}`, { value })];
  return [
    ...timeLines,
    ...line('vehicle', requiredText('vehicleLabel', details.vehicleLabel)),
    ...line('plate', details.plate),
    ...line('reason', details.reason),
  ].join('\n');
}

/** Name, address and phone of the workshop as one paragraph. */
function workshopBlock(
  t: ReturnType<typeof createEmailTranslator>,
  input: { senderName: string; details: AppointmentMailDetails },
): string[] {
  const { address, phone } = input.details;
  return [
    [
      requiredText('senderName', input.senderName),
      ...(address ? [address] : []),
      ...(phone ? [t('customer.appointmentDetails.phone', { phone })] : []),
    ].join('\n'),
  ];
}

export function renderPickupDelayedEmail(
  input: PickupDelayedInput,
): EmailDraft {
  const documentLocale = resolveDocumentLocale(input);
  const t = createEmailTranslator(documentLocale);
  const orderNumber = requiredText('orderNumber', input.orderNumber);
  const vehicleLabel = requiredText('vehicleLabel', input.vehicleLabel);
  const pickupAt = formatWorkshopEstimateValidUntil(
    requiredInstant('pickupAt', input.pickupAt),
  );
  return draft(input, CUSTOMER_TEMPLATE_IDS.pickupDelayed, documentLocale, {
    subject: t('customer.pickupDelayed.subject', { orderNumber }),
    paragraphs: [
      t('customer.pickupDelayed.body', { vehicleLabel, pickupAt }),
      t('customer.pickupDelayed.footer', {
        contactSentence: t('shared.contactSentence'),
      }),
    ],
  });
}

export function renderAppointmentConfirmationEmail(
  input: AppointmentConfirmationInput,
): EmailDraft {
  const documentLocale = resolveDocumentLocale(input);
  const t = createEmailTranslator(documentLocale);
  const orderNumber = requiredText('orderNumber', input.orderNumber);
  const appointment = requiredText('appointmentLabel', input.appointmentLabel);
  const contactSentence = t('shared.contactSentence');
  return {
    ...draft(
      input,
      CUSTOMER_TEMPLATE_IDS.appointmentConfirmation,
      documentLocale,
      {
        subject: t('customer.appointmentConfirmation.subject', { orderNumber }),
        paragraphs: [
          t('customer.appointmentConfirmation.body'),
          appointmentBlock(t, input.details, [
            t('customer.appointmentDetails.appointment', {
              value: appointment,
            }),
            ...pickupLines(t, input.pickupLabel),
          ]),
          ...workshopBlock(t, input),
          t('customer.appointmentDetails.calendar'),
          contactSentence,
          t('customer.appointmentConfirmation.footer', { orderNumber }),
        ],
      },
    ),
    calendar: input.calendar,
  };
}

/**
 * A value the copy is built from. A blank or multi-line value fails here: the writer would refuse it
 * later, and a line break in a subject would reach the header. The value is written without the spaces
 * around it, so a subject never carries trailing whitespace.
 */
function requiredText(name: string, value: string): string {
  if (value.trim() === '' || !isSingleLineText(value)) {
    throw new Error(
      `Customer message field ${name} must be a non-blank single line`,
    );
  }
  return value.trim();
}

/**
 * A date the copy formats. Intl prints the current time for undefined and 1 January 1970 for null, so a
 * missing or invalid date fails here instead of printing a wrong one.
 */
function requiredInstant(name: string, value: Date): Date {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new Error(`Customer message field ${name} must be a valid date`);
  }
  return value;
}

/**
 * The estimate link. The message has no attachment, so this link is the only way to the estimate. It must
 * be written as https://host/...: a link without the slashes is not clickable, and one with credentials
 * would put a password into a customer-facing link. Spaces and line breaks are refused before parsing. The
 * link written is the parsed form, so the address the customer opens is the one that was checked.
 */
function requiredHttpsUrl(name: string, value: string): string {
  const message = `Customer message field ${name} must be an absolute https URL without spaces or credentials`;
  if (
    !/^https:\/\//i.test(value) ||
    /\s/.test(value) ||
    !isSingleLineText(value)
  ) {
    throw new Error(message);
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(message);
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') {
    throw new Error(message);
  }
  return url.href;
}

function draft(
  input: CustomerMessageContext,
  templateId: string,
  documentLocale: DisplayLanguage,
  content: { subject: string; paragraphs: string[] },
): EmailDraft {
  const t = createEmailTranslator(documentLocale);
  const senderName = requiredText('senderName', input.senderName);
  const salutation = salutationFor(input.greeting, t('shared.defaultGreeting'));
  return {
    recipientEmail: input.recipientEmail,
    senderName,
    replyToEmail: input.replyToEmail ?? null,
    subject: content.subject,
    text: [
      `${salutation},`,
      ...content.paragraphs,
      `${t('shared.closing')}\n${senderName}`,
    ].join('\n\n'),
    templateId,
    templateVersion: CUSTOMER_TEMPLATE_VERSION,
    documentLocale,
  };
}

/**
 * The salutation without the comma the copy adds. Commas and spaces at either end are dropped, and a
 * greeting that is blank once they are gone gets the neutral form.
 */
function salutationFor(
  greeting: string | null | undefined,
  defaultGreeting: string,
): string {
  if (!greeting || greeting.trim() === '') {
    return defaultGreeting;
  }
  const salutation = requiredText('greeting', greeting).replace(
    /^[,\s]+|[,\s]+$/g,
    '',
  );
  return salutation === '' ? defaultGreeting : salutation;
}
