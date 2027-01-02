import { describe, expect, it } from 'vitest';
import {
  ONLINE_BOOKING_REJECTION_REASONS,
  renderOnlineBookingAcceptedEmail,
  renderOnlineBookingCancelledEmail,
  renderOnlineBookingOtpEmail,
  renderOnlineBookingReceivedEmail,
  renderOnlineBookingRejectedEmail,
} from './online-booking-emails.js';

const WORKSHOP = {
  name: 'Werkstatt Muster',
  address: 'Hauptstraße 1, 1010 Wien',
  phone: '+43 1 234567',
  replyToEmail: 'office@werkstatt.example',
};
const START = new Date('2026-12-14T08:00:00.000Z');
const CUSTOMER = { name: 'Max Mustermann', plate: 'w 123 ab' };
const REQUEST = {
  customer: CUSTOMER,
  appointmentTypeName: 'Inspection',
  requestedAt: START,
  timeZone: 'Europe/Vienna',
};

/** Marketing phrases and upsell links that must never appear in a booking mail (AUT-1155 anti-criterion). */
const DENYLIST = [
  /https?:\/\//i,
  /www\./i,
  /€|eur\b|preis|price|rabatt|discount|gutschein|voucher|coupon/i,
  /angebot|offer|aktion|sale|newsletter|bewert|review|rate us|jetzt buchen|book now|book again|unsubscribe|abmelden/i,
];

function expectNoMarketing(text: string) {
  for (const pattern of DENYLIST) {
    expect(text).not.toMatch(pattern);
  }
}

describe('online booking emails', () => {
  const accepted = (locale: 'de' | 'en') =>
    renderOnlineBookingAcceptedEmail({
      recipientEmail: 'kunde@example.com',
      locale,
      workshop: WORKSHOP,
      customer: CUSTOMER,
      appointmentTypeName: 'Inspection',
      startAt: START,
      timeZone: 'Europe/Vienna',
    });

  it('renders the German confirmation with the appointment facts in the site time zone', () => {
    const draft = accepted('de');
    expect(draft.documentLocale).toBe('de');
    expect(draft.text).toContain('Guten Tag Max Mustermann,');
    expect(draft.text).toContain('Werkstatt Muster');
    expect(draft.text).toContain('09:00');
    expect(draft.text).toContain('Inspection');
    expect(draft.text).toContain('Hauptstraße 1, 1010 Wien');
    expect(draft.text).toContain('+43 1 234567');
    expect(draft.replyToEmail).toBe('office@werkstatt.example');
    expect(draft.senderName).toBe('Werkstatt Muster');
  });

  it.each([
    ['de', 'Neuer Termin', 'statt', 'Wunschtermin', 'nicht möglich'],
    ['en', 'New time', 'instead of', 'Your requested time', 'not available'],
  ] as const)(
    'AUT-3791: WHEN staff booked another start THEN the %s subject and text name the requested and the new time',
    (locale, lead, joiner, wishLabel, refusal) => {
      const draft = renderOnlineBookingAcceptedEmail({
        recipientEmail: 'kunde@example.com',
        locale,
        workshop: WORKSHOP,
        customer: CUSTOMER,
        appointmentTypeName: 'Inspection',
        startAt: new Date('2026-12-15T06:30:00.000Z'),
        requestedStartAt: START,
        timeZone: 'Europe/Vienna',
      });
      expect(draft.subject).toContain(lead);
      expect(draft.subject).toContain(joiner);
      expect(draft.text).toContain(wishLabel);
      expect(draft.text).toContain(refusal);
      for (const value of [draft.subject, draft.text]) {
        expect(value).toContain('07:30');
        expect(value).toContain('09:00');
      }
      expect(draft.text).not.toMatch(/ist bestätigt|is confirmed/);
      expectNoMarketing(`${draft.subject}\n${draft.text}`);
    },
  );

  it('renders the English confirmation when the customer language is English', () => {
    const draft = accepted('en');
    expect(draft.documentLocale).toBe('en');
    expect(draft.text).toContain('Hello Max Mustermann,');
    expect(draft.text).toContain('is confirmed');
    expect(draft.text).toContain('Phone: +43 1 234567');
    expect(draft.text).not.toContain('Guten Tag');
  });

  const WISH = new Date('2027-01-12T08:00:00.000Z');
  const attached = (
    locale: 'de' | 'en',
    appointmentAt: Date | null,
    workshop: Parameters<
      typeof renderOnlineBookingAcceptedEmail
    >[0]['workshop'] = WORKSHOP,
  ) =>
    renderOnlineBookingAcceptedEmail({
      recipientEmail: 'kunde@example.com',
      locale,
      workshop,
      customer: CUSTOMER,
      appointmentTypeName: 'Reifenwechsel',
      attached: { appointmentAt, wishAt: WISH },
      timeZone: 'Europe/Vienna',
    });

  it.each([
    [
      'de',
      'Wir erledigen Reifenwechsel bei Ihrem Termin am Montag, 14. Dezember 2026 um 09:00 mit. Ihr Wunschtermin am Dienstag, 12. Jänner 2027 um 09:00 entfällt.',
    ],
    [
      'en',
      'We will take care of Reifenwechsel at your appointment on Monday, 14 December 2026 at 09:00. Your requested time on Tuesday, 12 January 2027 at 09:00 no longer applies.',
    ],
  ] as const)(
    'AUT-3777: names the order appointment, the type and the dropped wish (%s)',
    (locale, sentences) => {
      const draft = attached(locale, START);
      expect(draft.text).toContain(sentences);
      expect(draft.text).toContain('Hauptstraße 1, 1010 Wien');
      expect(`${draft.subject}\n${draft.text}`).not.toMatch(
        /Terminbestätigung|appointment confirmation|is confirmed|bestätigt/i,
      );
      expectNoMarketing(`${draft.subject}\n${draft.text}`);
    },
  );

  it.each([
    [
      'de',
      'Den Termin stimmen wir mit Ihnen ab. Ihr Wunschtermin am Dienstag, 12. Jänner 2027 um 09:00 entfällt.',
    ],
    [
      'en',
      'We will agree on the time with you. Your requested time on Tuesday, 12 January 2027 at 09:00 no longer applies.',
    ],
  ] as const)(
    'AUT-3777: without an order appointment, says the time is still to be agreed (%s)',
    (locale, sentences) => {
      const draft = attached(locale, null);
      expect(draft.text).toContain(sentences);
      expect(draft.text).toContain('Reifenwechsel');
      expect(draft.subject).toContain('Werkstatt Muster');
      expect(draft.subject).not.toMatch(/\d{2}:\d{2}|Terminbest|confirmation/i);
    },
  );

  it('AUT-3777: drops nothing when the order appointment is the wished time', () => {
    const draft = attached('de', WISH, {
      ...WORKSHOP,
      address: null,
      phone: null,
    });
    expect(draft.text).toContain('12. Jänner 2027 um 09:00 mit.');
    expect(draft.text).not.toContain('entfällt');
  });

  it('leaves out address and phone the workshop has not entered', () => {
    const draft = renderOnlineBookingAcceptedEmail({
      recipientEmail: 'kunde@example.com',
      locale: 'en',
      workshop: { ...WORKSHOP, address: null, phone: null },
      customer: CUSTOMER,
      appointmentTypeName: 'Inspection',
      startAt: START,
      timeZone: 'Europe/Vienna',
    });
    expect(draft.text).not.toContain('Address:');
    expect(draft.text).not.toContain('Phone:');
  });

  it.each(['de', 'en'] as const)(
    'confirmation in %s carries no marketing phrase, link or price',
    (locale) => {
      const draft = accepted(locale);
      expectNoMarketing(`${draft.subject}\n${draft.text}`);
    },
  );

  it.each(
    ONLINE_BOOKING_REJECTION_REASONS.flatMap((reason) =>
      (['de', 'en'] as const).map((locale) => [reason, locale] as const),
    ),
  )(
    'notice for %s in %s is neutral and has no raw key or marketing',
    (reason, locale) => {
      const draft = renderOnlineBookingRejectedEmail({
        ...REQUEST,
        recipientEmail: 'kunde@example.com',
        locale,
        workshop: WORKSHOP,
        reason,
      });
      expect(draft.documentLocale).toBe(locale);
      expect(draft.text).not.toContain('onlineBooking.');
      expect(draft.text).toContain('+43 1 234567');
      expectNoMarketing(`${draft.subject}\n${draft.text}`);
    },
  );

  it.each(['de', 'en'] as const)(
    'AUT-1888: writes the trimmed staff note after the reason in %s',
    (locale) => {
      const draft = renderOnlineBookingRejectedEmail({
        ...REQUEST,
        recipientEmail: 'kunde@example.com',
        locale,
        workshop: WORKSHOP,
        reason: 'OTHER',
        note: '  Nur mit eingelagerten Reifen.  ',
      });
      expect(draft.text).toContain('\n\nNur mit eingelagerten Reifen.\n\n');
      expect(draft.text).toContain('+43 1 234567');
    },
  );

  it('AUT-1888: adds no extra paragraph without a note', () => {
    const base = {
      ...REQUEST,
      recipientEmail: 'kunde@example.com',
      locale: 'de' as const,
      workshop: WORKSHOP,
      reason: 'NO_CAPACITY' as const,
    };
    expect(renderOnlineBookingRejectedEmail({ ...base, note: '  ' }).text).toBe(
      renderOnlineBookingRejectedEmail(base).text,
    );
  });

  it('asks the customer to get in touch without a phone number', () => {
    const draft = renderOnlineBookingRejectedEmail({
      ...REQUEST,
      recipientEmail: 'kunde@example.com',
      locale: 'de',
      workshop: { ...WORKSHOP, phone: null },
      reason: 'NO_CAPACITY',
    });
    expect(draft.text).toContain('Bitte kontaktieren Sie uns direkt.');
  });

  it('refuses a multi-line workshop name instead of writing it into a header', () => {
    expect(() =>
      renderOnlineBookingRejectedEmail({
        ...REQUEST,
        recipientEmail: 'kunde@example.com',
        locale: 'de',
        workshop: { ...WORKSHOP, name: 'A\nBcc: x@example.com' },
        reason: 'OTHER',
      }),
    ).toThrow();
  });
});

describe('online booking emails name the request (AUT-3793)', () => {
  const base = {
    ...REQUEST,
    recipientEmail: 'kunde@example.com',
    workshop: WORKSHOP,
  };
  const acceptedFor = (customer: typeof CUSTOMER) =>
    renderOnlineBookingAcceptedEmail({
      ...base,
      locale: 'de',
      customer,
      startAt: START,
    });
  const declined = (
    locale: 'de' | 'en',
    reason: 'NO_CAPACITY' | 'EXPIRED' | 'ONLINE_BOOKING_DISABLED',
  ) => renderOnlineBookingRejectedEmail({ ...base, locale, reason });

  it('writes the whole German confirmation', () => {
    expect(acceptedFor(CUSTOMER).text).toBe(
      [
        'Guten Tag Max Mustermann,',
        'Ihr Termin bei Werkstatt Muster ist bestätigt.',
        'Termin: Montag, 14. Dezember 2026 um 09:00\nArt: Inspection\nKennzeichen: W 123 AB\nAdresse: Hauptstraße 1, 1010 Wien\nTelefon: +43 1 234567',
        'Zum Absagen oder Ändern rufen Sie uns an oder antworten Sie auf diese E-Mail.',
        'Dies ist eine Terminbestätigung, keine Auftragserteilung.',
        'Mit freundlichen Grüßen\nWerkstatt Muster',
      ].join('\n\n'),
    );
  });

  it.each(['NO_CAPACITY', 'EXPIRED'] as const)(
    'writes the whole German notice for %s',
    (reason) => {
      expect(declined('de', reason).text).toBe(
        [
          'Guten Tag Max Mustermann,',
          'wir können Ihre Terminanfrage nicht bestätigen.',
          'Angefragter Termin: Montag, 14. Dezember 2026 um 09:00\nArt: Inspection\nKennzeichen: W 123 AB',
          reason === 'EXPIRED'
            ? 'Die Reservierung ist abgelaufen.'
            : 'Zu diesem Zeitpunkt ist kein Platz frei.',
          'Bitte rufen Sie uns an: +43 1 234567',
          'Mit freundlichen Grüßen\nWerkstatt Muster',
        ].join('\n\n'),
      );
    },
  );

  it('names the same facts in English', () => {
    expect(declined('en', 'EXPIRED').text).toContain(
      'Requested time: Monday, 14 December 2026 at 09:00\nType: Inspection\nLicence plate: W 123 AB',
    );
  });

  it('names name and plate when the request was added to an order', () => {
    const draft = renderOnlineBookingAcceptedEmail({
      ...base,
      locale: 'de',
      attached: { appointmentAt: null, wishAt: START },
    });
    expect(draft.text).toContain('Guten Tag Max Mustermann,');
    expect(draft.text).toContain('Art: Inspection\nKennzeichen: W 123 AB');
    expect(draft.text).toContain('14. Dezember 2026 um 09:00 entfällt');
  });

  it('leaves the time out when the request has none', () => {
    const draft = renderOnlineBookingRejectedEmail({
      ...base,
      locale: 'de',
      reason: 'OTHER',
      requestedAt: null,
    });
    expect(draft.text).not.toContain('Angefragter Termin');
    expect(draft.text).toContain('Art: Inspection\nKennzeichen: W 123 AB');
  });

  it('names no single request in the switch-off notice, which covers all of them', () => {
    const { text } = declined('de', 'ONLINE_BOOKING_DISABLED');
    expect(text).toContain('Guten Tag Max Mustermann,');
    expect(text).not.toContain('Kennzeichen');
    expect(text).not.toContain('Inspection');
  });

  it('keeps line breaks and invisible characters in name and plate out of subject and text', () => {
    const draft = acceptedFor({
      name: 'Max\r\nBcc: x@example.com\u2028\u202eMustermann',
      plate: 'w 1\n23 ab',
    });
    expect(draft.subject).toBe(acceptedFor(CUSTOMER).subject);
    expect(draft.text).toContain(
      'Guten Tag Max Bcc: x@example.com Mustermann,\n\n',
    );
    expect(draft.text).toContain('Kennzeichen: W 1 23 AB\n');
  });

  it('writes typed placeholders and markup as they are', () => {
    const name = '$t(shared.closing) {{workshop}} <b>';
    expect(acceptedFor({ ...CUSTOMER, name }).text).toContain(
      `Guten Tag ${name},`,
    );
  });

  it('falls back to the neutral greeting and no plate line when both are blank', () => {
    const { text } = acceptedFor({ name: ' \n ', plate: '' });
    expect(text).toContain('Sehr geehrte Damen und Herren,');
    expect(text).not.toContain('Kennzeichen');
  });

  it('keeps name and plate out of the code mail', () => {
    const { text, subject } = renderOnlineBookingOtpEmail({
      recipientEmail: 'kunde@example.com',
      locale: 'de',
      workshop: WORKSHOP,
      code: '042137',
      validityMinutes: 10,
    });
    expect(text).toContain('Sehr geehrte Damen und Herren,');
    expect(`${subject}\n${text}`).not.toMatch(/Mustermann|Kennzeichen/);
  });
});

describe('online booking cancellation email (AUT-3784)', () => {
  it.each([
    ['de', 'Termin abgesagt', 'wurde abgesagt', '09:00'],
    ['en', 'Appointment cancelled', 'has been cancelled', '09:00'],
  ] as const)(
    'renders the %s notice with the appointment, the staff message and no marketing',
    (locale, subject, intro, time) => {
      const draft = renderOnlineBookingCancelledEmail({
        recipientEmail: 'kunde@example.com',
        locale,
        workshop: WORKSHOP,
        appointmentTypeName: 'Inspection',
        startAt: START,
        timeZone: 'Europe/Vienna',
        note: '  Lift defect.  ',
      });

      expect(draft.subject).toContain(subject);
      expect(draft.text).toContain(intro);
      expect(draft.text).toContain(time);
      expect(draft.text).toContain('Lift defect.');
      expect(draft.text).toContain('+43 1 234567');
      expectNoMarketing(draft.text);
    },
  );
});

describe('online booking request-received email (AUT-3803)', () => {
  it.each([
    ['de', 'noch nicht bestätigt', 'Sie hören bis', 'Kennzeichen: W 123 AB'],
    [
      'en',
      'not yet confirmed',
      'You will hear from us by',
      'Licence plate: W 123 AB',
    ],
  ] as const)(
    'says in %s that it is not confirmed and names time, type, plate, address and the answer deadline',
    (locale, notConfirmed, hearBy, plate) => {
      const draft = renderOnlineBookingReceivedEmail({
        ...REQUEST,
        recipientEmail: 'kunde@example.com',
        locale,
        workshop: WORKSHOP,
        answerBy: new Date('2026-12-11T13:30:00.000Z'),
      });
      expect(draft.templateId).toBe('online_booking.received');
      expect(draft.documentLocale).toBe(locale);
      expect(draft.subject).toContain(notConfirmed);
      expect(draft.subject).toContain('09:00');
      expect(draft.text).toContain('Inspection');
      expect(draft.text).toContain(plate);
      expect(draft.text).toContain('Hauptstraße 1, 1010 Wien');
      expect(draft.text).toContain(hearBy);
      expect(draft.text).toContain('14:30');
      expectNoMarketing(draft.text);
    },
  );
});

describe('online booking code email', () => {
  const otp = (locale: 'de' | 'en', code = '042137') =>
    renderOnlineBookingOtpEmail({
      recipientEmail: 'kunde@example.com',
      locale,
      workshop: WORKSHOP,
      code,
      validityMinutes: 10,
    });

  it.each(['de', 'en'] as const)(
    'carries only the code, its validity and the workshop (%s)',
    (locale) => {
      const draft = otp(locale);
      expect(draft.text).toContain('042137');
      expect(draft.text).toContain('10');
      expect(draft.subject).toContain('Werkstatt Muster');
      expect(draft.subject).not.toContain('042137');
      expect(draft.documentLocale).toBe(locale);
      expect(draft.templateId).toBe('online_booking.otp');
      expectNoMarketing(draft.text);
    },
  );

  it.each(['de', 'en'] as const)(
    'names the workshop address and phone like the confirmation mail (%s)',
    (locale) => {
      const { text } = otp(locale);
      expect(text).toContain('Hauptstraße 1, 1010 Wien');
      expect(text).toContain('+43 1 234567');
    },
  );

  it('leaves the contact lines out when the workshop has none', () => {
    const draft = renderOnlineBookingOtpEmail({
      recipientEmail: 'kunde@example.com',
      locale: 'de',
      workshop: { ...WORKSHOP, address: null, phone: null },
      code: '042137',
      validityMinutes: 10,
    });
    expect(draft.text).not.toContain('+43');
    expect(draft.text).not.toContain('Hauptstraße');
  });

  it('rejects a code that is not six digits', () => {
    expect(() => otp('de', '12 34')).toThrow('six digits');
  });
});
