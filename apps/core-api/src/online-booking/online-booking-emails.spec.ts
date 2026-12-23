import {
  ONLINE_BOOKING_REJECTION_REASONS,
  renderOnlineBookingAcceptedEmail,
  renderOnlineBookingCancelledEmail,
  renderOnlineBookingOtpEmail,
  renderOnlineBookingRejectedEmail,
} from './online-booking-emails.js';

const WORKSHOP = {
  name: 'Werkstatt Muster',
  address: 'Hauptstraße 1, 1010 Wien',
  phone: '+43 1 234567',
  replyToEmail: 'office@werkstatt.example',
};
const START = new Date('2026-12-14T08:00:00.000Z');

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
      appointmentTypeName: 'Inspection',
      startAt: START,
      timeZone: 'Europe/Vienna',
    });

  it('renders the German confirmation with the appointment facts in the site time zone', () => {
    const draft = accepted('de');
    expect(draft.documentLocale).toBe('de');
    expect(draft.text).toContain('Sehr geehrte Damen und Herren');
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
    expect(draft.text).toContain('Dear Sir or Madam');
    expect(draft.text).toContain('is confirmed');
    expect(draft.text).toContain('Phone: +43 1 234567');
    expect(draft.text).not.toContain('Sehr geehrte');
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
        recipientEmail: 'kunde@example.com',
        locale: 'de',
        workshop: { ...WORKSHOP, name: 'A\nBcc: x@example.com' },
        reason: 'OTHER',
      }),
    ).toThrow();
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
