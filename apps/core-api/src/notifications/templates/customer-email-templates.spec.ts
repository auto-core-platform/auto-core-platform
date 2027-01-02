import { describe, expect, it } from 'vitest';
import { buildEmailColumns } from '../notification-outbox.email-columns.js';
import {
  formatWorkshopEstimateDate,
  formatWorkshopEstimateValidUntil,
} from '../../workshop/workshop-estimate-snapshot.js';
import {
  CUSTOMER_TEMPLATE_IDS,
  CUSTOMER_TEMPLATE_VERSION,
  renderEstimateApprovalConfirmedEmail,
  renderEstimateSentEmail,
  renderAppointmentRescheduledEmail,
  renderOrderReadyEmail,
  renderPrivacyDeclarationSignatureLinkEmail,
} from './customer-email-templates.js';

const RECIPIENT = {
  recipientEmail: 'max.muster@example.at',
  senderName: 'Werkstatt Muster',
  replyToEmail: 'werkstatt@example.at',
};

const APPROVAL_URL = 'https://portal.example.at/approve/demo-token';

// 27 October 2026 is after the switch to winter time, so 09:00 UTC is 10:00 in Vienna.
const VALID_UNTIL = new Date('2026-10-27T09:00:00Z');
// 13 October 2026 is summer time, so 08:30 UTC is 10:30 in Vienna on the same day.
const SUMMER_VALID_UNTIL = new Date('2026-10-13T08:30:00Z');
// 13 October 22:30 UTC is 00:30 on 14 October in Vienna: the date differs between UTC and Vienna.
const APPROVED_FACTS = { version: 2, totalGross: '264.00' };
const APPROVED_AT = new Date('2026-10-13T22:30:00Z');

/** Informal second-person forms. The customer is addressed as Sie throughout. */
const INFORMAL_FORM = /\b(du|dich|dir|dein\w*|euch|euer\w*)\b/i;

describe('customer email templates (AUT-356 phase 3)', () => {
  it.each([
    ['de', ' +43 1 234567 ', 'Werkstatt anrufen: +43 1 234567'],
    ['en', '+43 1 234567', 'Call the workshop: +43 1 234567'],
    ['de', null, null],
    ['de', '   ', null],
  ] as const)(
    'adds the call line of the estimate email only with a phone (AUT-3887, %s %s)',
    (documentLocale, workshopPhone, line) => {
      const draft = renderEstimateSentEmail({
        ...RECIPIENT,
        estimateNumber: 'KV-2026-0005',
        vehicleLabel: 'VW Golf VII',
        approvalUrl: APPROVAL_URL,
        validUntil: VALID_UNTIL,
        documentLocale,
        workshopPhone,
      });

      if (line) {
        expect(draft.text).toContain(line);
      } else {
        expect(draft.text).not.toMatch(/anrufen|Call the workshop/);
      }
    },
  );

  it('renders a revised estimate with version, replaced version, date and new amount (AUT-1930, DE)', () => {
    const draft = renderEstimateSentEmail({
      ...RECIPIENT,
      estimateNumber: 'KV-2026-0005',
      vehicleLabel: 'VW Golf VII',
      approvalUrl: APPROVAL_URL,
      validUntil: VALID_UNTIL,
      revision: {
        version: 2,
        replacesVersion: 1,
        replacesSentAt: APPROVED_AT,
        totalGross: '456.00',
      },
    });

    expect(draft.subject).toBe(
      'Aktualisierter Kostenvoranschlag KV-2026-0005 (Version 2)',
    );
    expect(draft.text).toContain(
      'wurde aktualisiert (Version 2, ersetzt Version 1 vom 14.10.2026). Neuer Betrag: 456,00\u00a0€',
    );
    expect(draft.text).toContain(APPROVAL_URL);
    expect(draft.text).not.toContain('erstellt.');
  });

  it('renders a revised estimate in English (AUT-1930)', () => {
    const draft = renderEstimateSentEmail({
      ...RECIPIENT,
      documentLocale: 'en',
      estimateNumber: 'KV-2026-0005',
      vehicleLabel: 'VW Golf VII',
      approvalUrl: APPROVAL_URL,
      validUntil: VALID_UNTIL,
      revision: {
        version: 3,
        replacesVersion: 2,
        replacesSentAt: APPROVED_AT,
        totalGross: '1234.50',
      },
    });

    expect(draft.subject).toBe('Updated estimate KV-2026-0005 (version 3)');
    expect(draft.text).toContain(
      'version 3, replaces version 2 of 14 October 2026',
    );
    expect(draft.text).toContain('New amount: €1,234.50 gross');
  });

  it('renders the estimate-sent draft in the Sie form, linking the estimate with its validity date', () => {
    const draft = renderEstimateSentEmail({
      ...RECIPIENT,
      estimateNumber: 'KV-2026-0001',
      vehicleLabel: 'VW Golf',
      approvalUrl: APPROVAL_URL,
      validUntil: VALID_UNTIL,
    });

    expect(draft.subject).toBe('Kostenvoranschlag KV-2026-0001');
    expect(draft.text).toContain('Sehr geehrte Damen und Herren,');
    expect(draft.text).toContain(
      'wir haben für Ihr Fahrzeug VW Golf den Kostenvoranschlag KV-2026-0001 erstellt.',
    );
    expect(draft.text).toContain(
      `Den Kostenvoranschlag können Sie unter folgendem Link einsehen: ${APPROVAL_URL}`,
    );
    expect(draft.text).toContain('gültig bis 27.10.2026, 10:00 Uhr');
    expect(draft.text).not.toMatch(/\banbei\b/i);
    expect(draft.text).toMatch(/\bSie\b/);
    expect(draft.text).not.toMatch(INFORMAL_FORM);
    expect(
      draft.text.endsWith('Mit freundlichen Grüßen\nWerkstatt Muster'),
    ).toBe(true);
  });

  it('renders the validity cut-off in summer time when the estimate expires in summer', () => {
    const draft = renderEstimateSentEmail({
      ...RECIPIENT,
      estimateNumber: 'KV-2026-0002',
      vehicleLabel: 'VW Golf',
      approvalUrl: APPROVAL_URL,
      validUntil: SUMMER_VALID_UNTIL,
    });

    expect(draft.text).toContain('gültig bis 13.10.2026, 10:30 Uhr');
  });

  it('renders the approval confirmation with the approval date in Vienna time', () => {
    const draft = renderEstimateApprovalConfirmedEmail({
      ...RECIPIENT,
      ...APPROVED_FACTS,
      estimateNumber: 'KV-2026-0001',
      approvedAt: APPROVED_AT,
    });

    expect(draft.subject).toBe(
      'Bestätigung Ihrer Beauftragung: Kostenvoranschlag KV-2026-0001',
    );
    // In UTC this is still 13 October; in Vienna it is already 14 October.
    expect(draft.text).toContain(
      'Beauftragung zum Kostenvoranschlag KV-2026-0001 (Version 2) über',
    );
    expect(draft.text).toContain('am 14.10.2026, 00:30 Uhr.');
    expect(draft.text).toMatch(/\bIhre\b/);
    expect(draft.text).not.toMatch(INFORMAL_FORM);
  });

  it('renders the order-ready draft with the vehicle, without an invented appointment rule', () => {
    const draft = renderOrderReadyEmail({
      ...RECIPIENT,
      orderNumber: 'WO-2026-0001',
      vehicleLabel: 'Skoda Octavia',
    });

    expect(draft.subject).toBe('WO-2026-0001');
    expect(draft.text).toContain('Arbeiten an Ihrem Fahrzeug Skoda Octavia');
    expect(draft.text).toContain('Sie können Ihr Fahrzeug bei uns abholen.');
    expect(draft.text).toContain(
      'Diese E-Mail betrifft Ihren Auftrag Nr. WO-2026-0001.',
    );
    expect(draft.text).not.toContain('Termin');
    expect(draft.text).not.toMatch(INFORMAL_FORM);
  });

  it('renders the moved-appointment draft with the old and the new time in the Sie form (AUT-2078)', () => {
    const MOVED = {
      orderNumber: 'WO-2026-0010',
      details: {
        vehicleLabel: 'Audi A4',
        plate: 'W-10037T',
        reason: 'Service',
        address: 'Hauptstraße 1, 1010 Wien',
        phone: '+43 1 234',
      },
      previousLabel: 'Montag, 07.12.2026, 08:00 Uhr',
      newLabel: 'Mittwoch, 09.12.2026, 08:00 Uhr',
      calendar: 'BEGIN:VCALENDAR',
    };
    const de = renderAppointmentRescheduledEmail({
      ...RECIPIENT,
      ...MOVED,
    });
    const en = renderAppointmentRescheduledEmail({
      ...RECIPIENT,
      ...MOVED,
      documentLocale: 'en',
    });

    expect(de.subject).toContain('WO-2026-0010');
    expect(de.text).toContain('07.12.2026, 08:00');
    expect(de.text).toContain('09.12.2026, 08:00');
    expect(de.text).not.toMatch(INFORMAL_FORM);
    expect(en.text).toContain('has been moved');
    expect(en.text).toContain('09.12.2026, 08:00');
    expect(de.text).toContain(
      'Alter Termin: Montag, 07.12.2026, 08:00 Uhr\nNeuer Termin: Mittwoch, 09.12.2026, 08:00 Uhr',
    );
    expect(de.text).toContain(
      [
        'Fahrzeug: Audi A4',
        'Kennzeichen: W-10037T',
        'Anlass: Service',
        '',
        RECIPIENT.senderName,
        'Hauptstraße 1, 1010 Wien',
        'Telefon: +43 1 234',
      ].join('\n'),
    );
    expect(de.calendar).toBe('BEGIN:VCALENDAR');
  });

  it('uses a personal salutation when the caller supplies one', () => {
    const draft = renderOrderReadyEmail({
      ...RECIPIENT,
      greeting: 'Sehr geehrte Frau Muster',
      orderNumber: 'WO-2026-0001',
      vehicleLabel: 'Skoda Octavia',
    });

    expect(draft.text.startsWith('Sehr geehrte Frau Muster,\n\n')).toBe(true);
  });

  it('falls back to the neutral salutation when the greeting is blank', () => {
    const draft = renderOrderReadyEmail({
      ...RECIPIENT,
      greeting: '   ',
      orderNumber: 'WO-2026-0001',
      vehicleLabel: 'Skoda Octavia',
    });

    expect(draft.text.startsWith('Sehr geehrte Damen und Herren,\n\n')).toBe(
      true,
    );
  });

  it('marks every draft with its template id and version, and keeps the reply-to address', () => {
    const drafts = [
      renderEstimateSentEmail({
        ...RECIPIENT,
        estimateNumber: 'KV-2026-0001',
        vehicleLabel: 'VW Golf',
        approvalUrl: APPROVAL_URL,
        validUntil: VALID_UNTIL,
      }),
      renderEstimateApprovalConfirmedEmail({
        ...RECIPIENT,
        ...APPROVED_FACTS,
        estimateNumber: 'KV-2026-0001',
        approvedAt: APPROVED_AT,
      }),
      renderOrderReadyEmail({
        ...RECIPIENT,
        orderNumber: 'WO-2026-0001',
        vehicleLabel: 'Skoda Octavia',
      }),
    ];

    expect(drafts.map((draft) => draft.templateId)).toEqual([
      CUSTOMER_TEMPLATE_IDS.estimateSent,
      CUSTOMER_TEMPLATE_IDS.estimateApprovalConfirmed,
      CUSTOMER_TEMPLATE_IDS.orderReady,
    ]);
    for (const draft of drafts) {
      expect(draft.templateVersion).toBe(CUSTOMER_TEMPLATE_VERSION);
      expect(draft.replyToEmail).toBe(RECIPIENT.replyToEmail);
    }
  });

  it('refuses a blank field or a link that is not https, rather than writing it into the copy', () => {
    expect(() =>
      renderEstimateSentEmail({
        ...RECIPIENT,
        estimateNumber: 'KV-2026-0001',
        vehicleLabel: '  ',
        approvalUrl: APPROVAL_URL,
        validUntil: VALID_UNTIL,
      }),
    ).toThrow('vehicleLabel');
    expect(() =>
      renderEstimateSentEmail({
        ...RECIPIENT,
        estimateNumber: '',
        vehicleLabel: 'VW Golf',
        approvalUrl: APPROVAL_URL,
        validUntil: VALID_UNTIL,
      }),
    ).toThrow('estimateNumber');
    expect(() =>
      renderEstimateSentEmail({
        ...RECIPIENT,
        estimateNumber: 'KV-2026-0001',
        vehicleLabel: 'VW Golf',
        approvalUrl: '',
        validUntil: VALID_UNTIL,
      }),
    ).toThrow('approvalUrl');
    expect(() =>
      renderEstimateSentEmail({
        ...RECIPIENT,
        estimateNumber: 'KV-2026-0001',
        vehicleLabel: 'VW Golf',
        approvalUrl: 'http://portal.example.at/approve/demo-token',
        validUntil: VALID_UNTIL,
      }),
    ).toThrow('approvalUrl');
    expect(() =>
      renderEstimateApprovalConfirmedEmail({
        ...RECIPIENT,
        ...APPROVED_FACTS,
        estimateNumber: ' ',
        approvedAt: APPROVED_AT,
      }),
    ).toThrow('estimateNumber');
    expect(() =>
      renderOrderReadyEmail({
        ...RECIPIENT,
        orderNumber: '',
        vehicleLabel: 'Skoda Octavia',
      }),
    ).toThrow('orderNumber');
    expect(() =>
      renderOrderReadyEmail({
        ...RECIPIENT,
        orderNumber: 'WO-2026-0001',
        vehicleLabel: '',
      }),
    ).toThrow('vehicleLabel');
    expect(() =>
      renderEstimateSentEmail({
        ...RECIPIENT,
        estimateNumber: 'KV-2026-0001\nBcc: someone@example.at',
        vehicleLabel: 'VW Golf',
        approvalUrl: APPROVAL_URL,
        validUntil: VALID_UNTIL,
      }),
    ).toThrow('estimateNumber');
    expect(() =>
      renderOrderReadyEmail({
        ...RECIPIENT,
        senderName: '  ',
        orderNumber: 'WO-2026-0001',
        vehicleLabel: 'Skoda Octavia',
      }),
    ).toThrow('senderName');
    expect(() =>
      renderEstimateSentEmail({
        ...RECIPIENT,
        estimateNumber: 'KV-2026-0001',
        vehicleLabel: 'VW Golf',
        approvalUrl: 'https://portal.example.at/approve/ab\ncd',
        validUntil: VALID_UNTIL,
      }),
    ).toThrow('approvalUrl');
    expect(() =>
      renderEstimateSentEmail({
        ...RECIPIENT,
        estimateNumber: 'KV-2026-0001',
        vehicleLabel: 'VW Golf',
        approvalUrl: 'https://portal.example.at/approve/ab cd',
        validUntil: VALID_UNTIL,
      }),
    ).toThrow('approvalUrl');
  });

  it('refuses a multi-line order number, vehicle label or sender name', () => {
    expect(() =>
      renderOrderReadyEmail({
        ...RECIPIENT,
        orderNumber: 'WO-2026-0001\nBcc: someone@example.at',
        vehicleLabel: 'Skoda Octavia',
      }),
    ).toThrow('orderNumber');
    expect(() =>
      renderOrderReadyEmail({
        ...RECIPIENT,
        orderNumber: 'WO-2026-0001',
        vehicleLabel: 'Skoda\nOctavia',
      }),
    ).toThrow('vehicleLabel');
    expect(() =>
      renderOrderReadyEmail({
        ...RECIPIENT,
        senderName: 'Werkstatt\nBcc: someone@example.at',
        orderNumber: 'WO-2026-0001',
        vehicleLabel: 'Skoda Octavia',
      }),
    ).toThrow('senderName');
  });

  it('refuses a date that is missing or invalid, rather than printing a wrong one', () => {
    expect(() =>
      renderEstimateSentEmail({
        ...RECIPIENT,
        estimateNumber: 'KV-2026-0001',
        vehicleLabel: 'VW Golf',
        approvalUrl: APPROVAL_URL,
        validUntil: undefined as unknown as Date,
      }),
    ).toThrow('validUntil');
    expect(() =>
      renderEstimateSentEmail({
        ...RECIPIENT,
        estimateNumber: 'KV-2026-0001',
        vehicleLabel: 'VW Golf',
        approvalUrl: APPROVAL_URL,
        validUntil: new Date('not a date'),
      }),
    ).toThrow('validUntil');
    expect(() =>
      renderEstimateApprovalConfirmedEmail({
        ...RECIPIENT,
        ...APPROVED_FACTS,
        estimateNumber: 'KV-2026-0001',
        approvedAt: undefined as unknown as Date,
      }),
    ).toThrow('approvedAt');
    expect(() =>
      renderEstimateApprovalConfirmedEmail({
        ...RECIPIENT,
        ...APPROVED_FACTS,
        estimateNumber: 'KV-2026-0001',
        approvedAt: new Date('not a date'),
      }),
    ).toThrow('approvedAt');
  });

  it('refuses a link that is not written as https://host, or that carries credentials', () => {
    for (const approvalUrl of [
      'https:portal.example.at/approve/demo-token',
      'https:/portal.example.at/approve/demo-token',
      'https://user:pw@portal.example.at/approve/demo-token',
      'https://user@portal.example.at/approve/demo-token',
    ]) {
      expect(() =>
        renderEstimateSentEmail({
          ...RECIPIENT,
          estimateNumber: 'KV-2026-0001',
          vehicleLabel: 'VW Golf',
          approvalUrl,
          validUntil: VALID_UNTIL,
        }),
      ).toThrow('approvalUrl');
    }
  });

  it('writes the parsed form of the link, so the address the customer opens is the one checked', () => {
    for (const approvalUrl of [
      'https:///portal.example.at/approve/demo-token',
      'https://:@portal.example.at/approve/demo-token',
    ]) {
      const draft = renderEstimateSentEmail({
        ...RECIPIENT,
        estimateNumber: 'KV-2026-0001',
        vehicleLabel: 'VW Golf',
        approvalUrl,
        validUntil: VALID_UNTIL,
      });

      expect(draft.text).toContain(`einsehen: ${APPROVAL_URL}`);
    }
  });

  it('writes values without the spaces around them', () => {
    const draft = renderEstimateSentEmail({
      ...RECIPIENT,
      estimateNumber: ' KV-2026-0001 ',
      vehicleLabel: ' VW Golf ',
      approvalUrl: APPROVAL_URL,
      validUntil: VALID_UNTIL,
    });

    expect(draft.subject).toBe('Kostenvoranschlag KV-2026-0001');
    expect(draft.text).toContain(
      'für Ihr Fahrzeug VW Golf den Kostenvoranschlag KV-2026-0001 erstellt.',
    );
  });

  it('refuses a multi-line salutation and writes exactly one comma after the salutation', () => {
    expect(() =>
      renderOrderReadyEmail({
        ...RECIPIENT,
        greeting: 'Sehr geehrte Frau\nMuster',
        orderNumber: 'WO-2026-0001',
        vehicleLabel: 'Skoda Octavia',
      }),
    ).toThrow('greeting');

    for (const { greeting, salutation } of [
      {
        greeting: 'Sehr geehrte Frau Muster,',
        salutation: 'Sehr geehrte Frau Muster',
      },
      {
        greeting: 'Sehr geehrte Frau Muster,,',
        salutation: 'Sehr geehrte Frau Muster',
      },
      { greeting: ',', salutation: 'Sehr geehrte Damen und Herren' },
      { greeting: ', ,', salutation: 'Sehr geehrte Damen und Herren' },
      { greeting: ', Muster', salutation: 'Muster' },
      {
        greeting: 'Sehr geehrte Frau Muster, ,',
        salutation: 'Sehr geehrte Frau Muster',
      },
    ]) {
      const draft = renderOrderReadyEmail({
        ...RECIPIENT,
        greeting,
        orderNumber: 'WO-2026-0001',
        vehicleLabel: 'Skoda Octavia',
      });

      expect(draft.text.startsWith(`${salutation},\n\n`)).toBe(true);
    }
  });

  it('prints the cut-off and the approval date exactly as the estimate PDF does', () => {
    for (const validUntil of [VALID_UNTIL, SUMMER_VALID_UNTIL]) {
      const draft = renderEstimateSentEmail({
        ...RECIPIENT,
        estimateNumber: 'KV-2026-0001',
        vehicleLabel: 'VW Golf',
        approvalUrl: APPROVAL_URL,
        validUntil,
      });

      expect(draft.text).toContain(
        `gültig bis ${formatWorkshopEstimateValidUntil(validUntil)} Uhr`,
      );
    }

    const confirmation = renderEstimateApprovalConfirmedEmail({
      ...RECIPIENT,
      ...APPROVED_FACTS,
      estimateNumber: 'KV-2026-0001',
      approvedAt: APPROVED_AT,
    });

    expect(confirmation.text).toContain(
      `am ${formatWorkshopEstimateValidUntil(APPROVED_AT)} Uhr.`,
    );
  });

  it('prints the validity cut-off and the approval date after midnight in Vienna time, in winter time', () => {
    const draft = renderEstimateSentEmail({
      ...RECIPIENT,
      estimateNumber: 'KV-2026-0001',
      vehicleLabel: 'VW Golf',
      approvalUrl: APPROVAL_URL,
      validUntil: new Date('2026-10-26T23:30:00Z'),
    });
    // 26 October is winter time (UTC+1), so 23:30 UTC is 00:30 on 27 October in Vienna.
    expect(draft.text).toContain('gültig bis 27.10.2026, 00:30 Uhr');

    const confirmation = renderEstimateApprovalConfirmedEmail({
      ...RECIPIENT,
      ...APPROVED_FACTS,
      estimateNumber: 'KV-2026-0001',
      approvedAt: new Date('2026-11-10T23:30:00Z'),
    });
    // 10 November is winter time, so 23:30 UTC is 00:30 on 11 November in Vienna.
    expect(confirmation.text).toContain('am 11.11.2026, 00:30 Uhr.');
  });

  it('produces drafts the outbox writer accepts', () => {
    const drafts = [
      renderEstimateSentEmail({
        ...RECIPIENT,
        estimateNumber: 'KV-2026-0001',
        vehicleLabel: 'VW Golf',
        approvalUrl: APPROVAL_URL,
        validUntil: VALID_UNTIL,
      }),
      renderEstimateApprovalConfirmedEmail({
        ...RECIPIENT,
        ...APPROVED_FACTS,
        estimateNumber: 'KV-2026-0001',
        approvedAt: APPROVED_AT,
      }),
      renderOrderReadyEmail({
        ...RECIPIENT,
        orderNumber: 'WO-2026-0001',
        vehicleLabel: 'Skoda Octavia',
      }),
    ];

    for (const draft of drafts) {
      expect(() => buildEmailColumns(draft)).not.toThrow();
    }
  });

  describe('privacy declaration signature link (AUT-2734)', () => {
    const SIGNING_URL = 'https://sign.example.at/s/abc123';

    it('renders the German link email in the formal form with the link', () => {
      const draft = renderPrivacyDeclarationSignatureLinkEmail({
        ...RECIPIENT,
        controllerName: 'Autohaus Muster GmbH',
        signingUrl: SIGNING_URL,
      });

      expect(draft.templateId).toBe(
        CUSTOMER_TEMPLATE_IDS.privacyDeclarationSignatureLink,
      );
      expect(draft.templateVersion).toBe(CUSTOMER_TEMPLATE_VERSION);
      expect(draft.subject).toBe(
        'Datenschutzerklärung von Autohaus Muster GmbH unterschreiben',
      );
      expect(draft.text).toContain(SIGNING_URL);
      expect(draft.text).toContain('optionalen Einwilligungen');
      expect(draft.text).not.toMatch(INFORMAL_FORM);
    });

    it('renders the English link email', () => {
      const draft = renderPrivacyDeclarationSignatureLinkEmail({
        ...RECIPIENT,
        documentLocale: 'en',
        controllerName: 'Autohaus Muster GmbH',
        signingUrl: SIGNING_URL,
      });

      expect(draft.subject).toBe(
        'Sign the privacy declaration of Autohaus Muster GmbH',
      );
      expect(draft.text).toContain('Open and sign here: ' + SIGNING_URL);
      expect(draft.documentLocale).toBe('en');
    });

    it('refuses a link that is not an https URL', () => {
      expect(() =>
        renderPrivacyDeclarationSignatureLinkEmail({
          ...RECIPIENT,
          controllerName: 'Autohaus Muster GmbH',
          signingUrl: 'http://sign.example.at/s/abc123',
        }),
      ).toThrow('signingUrl');
    });

    it('builds outbox columns', () => {
      const draft = renderPrivacyDeclarationSignatureLinkEmail({
        ...RECIPIENT,
        controllerName: 'Autohaus Muster GmbH',
        signingUrl: SIGNING_URL,
      });

      expect(() => buildEmailColumns(draft)).not.toThrow();
    });
  });
});

describe('moved-appointment email: promised pickup (AUT-4146)', () => {
  it.each([
    ['de', 'Abholung zugesagt: Mittwoch, 09.12.2026, 16:00 Uhr.'],
    ['en', 'Promised pickup: Wednesday, 09.12.2026, 16:00.'],
  ] as const)('names it in %s only when one is given', (locale, sentence) => {
    const pickupLabel = sentence.slice(sentence.indexOf(': ') + 2, -1);
    const input = {
      recipientEmail: 'susi@example.at',
      senderName: 'Autohaus Muster GmbH',
      orderNumber: 'WO-2026-0010',
      details: {
        vehicleLabel: 'Audi A4',
        plate: null,
        reason: null,
        address: null,
        phone: null,
      },
      previousLabel: 'Montag, 07.12.2026, 08:00 Uhr',
      newLabel: 'Mittwoch, 09.12.2026, 08:00 Uhr',
      calendar: 'BEGIN:VCALENDAR',
      documentLocale: locale,
    };

    expect(
      renderAppointmentRescheduledEmail({
        ...input,
        pickupLabel,
      }).text,
    ).toContain(sentence);
    expect(renderAppointmentRescheduledEmail(input).text).not.toContain(
      sentence.slice(0, 12),
    );
  });
});
