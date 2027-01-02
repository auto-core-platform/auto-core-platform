import { describe, expect, it } from 'vitest';
import {
  CUSTOMER_TEMPLATE_IDS,
  renderEstimateSignatureLinkEmail,
} from './customer-email-templates.js';

const BASE = {
  recipientEmail: 'max.muster@example.at',
  senderName: 'Werkstatt Muster',
  estimateNumber: 'KV-2026-0005',
  vehicleLabel: 'VW Golf VII',
  signingUrl: 'https://sign.example.com/s/abc',
  // 27 October 2026 is winter time: 09:00 UTC is 10:00 in Vienna.
  validUntil: new Date('2026-10-27T09:00:00Z'),
};

describe('renderEstimateSignatureLinkEmail (AUT-2733)', () => {
  it('names the estimate and carries the signing link in the body only', () => {
    const draft = renderEstimateSignatureLinkEmail(BASE);

    expect(draft.templateId).toBe(CUSTOMER_TEMPLATE_IDS.estimateSignatureLink);
    expect(draft.subject).toContain('KV-2026-0005');
    expect(draft.text).toContain(BASE.signingUrl);
    expect(draft.text).toContain('27.10.2026');
    expect(draft.subject).not.toContain(BASE.signingUrl);
  });

  it('says that the signature is still pending in a reminder', () => {
    const first = renderEstimateSignatureLinkEmail(BASE);
    const reminder = renderEstimateSignatureLinkEmail({
      ...BASE,
      reminder: true,
    });

    expect(reminder.subject).not.toBe(first.subject);
    expect(reminder.text).toContain(BASE.signingUrl);
  });

  it('renders English when the customer document language is English', () => {
    const draft = renderEstimateSignatureLinkEmail({
      ...BASE,
      documentLocale: 'en',
    });

    expect(draft.subject).toContain('KV-2026-0005');
    expect(draft.text).not.toContain('Sehr geehrte');
  });

  it('refuses a signing link that is not https', () => {
    expect(() =>
      renderEstimateSignatureLinkEmail({
        ...BASE,
        signingUrl: 'http://sign.example.com/s/abc',
      }),
    ).toThrow();
  });
});
