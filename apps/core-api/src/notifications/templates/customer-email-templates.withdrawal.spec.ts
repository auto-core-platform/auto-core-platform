import {
  CUSTOMER_TEMPLATE_IDS,
  renderEstimateApprovalConfirmedEmail,
  renderWithdrawalReceiptEmail,
} from './customer-email-templates.js';

const RECIPIENT = {
  recipientEmail: 'erika@example.at',
  senderName: 'Werkstatt Muster',
};

const texts = (language: string) => ({
  information: [`FAKE ${language} information {{traderName}}`],
  instruction: [`FAKE ${language} instruction paragraph`],
  modelForm: [`FAKE ${language} model form paragraph`],
  earlyStartConsent: `FAKE ${language} early start request`,
});

const confirmation = (earlyStartRequested: boolean) =>
  renderEstimateApprovalConfirmedEmail({
    ...RECIPIENT,
    estimateNumber: 'KV-2027-0001',
    version: 1,
    totalGross: '264.00',
    approvedAt: new Date('2027-01-04T09:00:00.000Z'),
    distanceContract: {
      texts: [texts('first'), texts('second')],
      earlyStartRequested,
    },
  });

describe('withdrawal mails (AUT-4239)', () => {
  it('appends every language verbatim, without interpolation, to the order confirmation', () => {
    const text = confirmation(false).text;

    const first = text.indexOf('FAKE first information {{traderName}}');
    expect(first).toBeGreaterThan(-1);
    expect(text.indexOf('FAKE first model form paragraph')).toBeGreaterThan(
      first,
    );
    expect(text.indexOf('FAKE second instruction paragraph')).toBeGreaterThan(
      text.indexOf('FAKE first model form paragraph'),
    );
    expect(text).not.toContain('FAKE first early start request');
  });

  it('repeats the early start request only when it was made', () => {
    const requested = confirmation(true).text;

    expect(requested).toContain('FAKE first early start request');
    expect(requested).not.toContain('FAKE second early start request');
    expect(requested).not.toBe(confirmation(false).text);
  });

  it.each([
    ['de', '05.01.2027, 09:00 Uhr'],
    ['en', '09:00'],
  ] as const)(
    'confirms the receipt with order, plate, date and time (%s)',
    (documentLocale, time) => {
      const draft = renderWithdrawalReceiptEmail({
        ...RECIPIENT,
        orderNumber: 'WO-7',
        plate: 'G-123AB',
        receivedAt: new Date('2027-01-05T08:00:00.000Z'),
        documentLocale,
      });

      expect(draft.templateId).toBe(CUSTOMER_TEMPLATE_IDS.withdrawalReceipt);
      expect(draft.subject).toContain('WO-7');
      expect(draft.text).toContain('WO-7, G-123AB');
      expect(draft.text).toContain(time);
    },
  );

  it('names only the order without a plate', () => {
    const draft = renderWithdrawalReceiptEmail({
      ...RECIPIENT,
      orderNumber: 'WO-7',
      plate: null,
      receivedAt: new Date('2027-01-05T08:00:00.000Z'),
    });

    expect(draft.text).toContain('WO-7');
    expect(draft.text).not.toContain('WO-7,');
  });
});
