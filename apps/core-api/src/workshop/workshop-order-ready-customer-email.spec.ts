import { describe, expect, it } from 'vitest';
import { buildWorkshopOrderReadyCustomerEmail } from './workshop-order-ready-customer-email.js';

const BASE = {
  customer: { id: 'c1', contact_email_ok: true, email: 'kunde@example.at' },
  vehicle: { make: 'Skoda', model: 'Octavia' },
  sellerName: 'Werkstatt',
  orderNumber: 'WO-2026-0001',
  tenantDefaultLocale: 'de' as const,
};

describe('buildWorkshopOrderReadyCustomerEmail', () => {
  it('renders a draft when contact details are valid', () => {
    const result = buildWorkshopOrderReadyCustomerEmail(BASE);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.draft.subject).toBe('WO-2026-0001');
    }
  });

  it('AUT-1168: greets by salutation and title, and letter_salutation overrides', () => {
    const customer = {
      ...BASE.customer,
      type: 'PRIVATE' as const,
      first_name: 'Max',
      last_name: 'Muster',
      salutation: 'MR' as const,
      title: 'Dr.',
    };
    const generated = buildWorkshopOrderReadyCustomerEmail({ ...BASE, customer });
    const overridden = buildWorkshopOrderReadyCustomerEmail({
      ...BASE,
      customer: { ...customer, letter_salutation: 'Lieber Max' },
    });
    expect(generated).toMatchObject({ ok: true });
    expect(overridden).toMatchObject({ ok: true });
    if (generated.ok && overridden.ok) {
      expect(generated.draft.text).toMatch(/^Sehr geehrter Herr Dr\. Muster,/);
      expect(overridden.draft.text).toMatch(/^Lieber Max,/);
    }
  });

  it('refuses when contact_email_ok is false', () => {
    const result = buildWorkshopOrderReadyCustomerEmail({
      ...BASE,
      customer: { ...BASE.customer, contact_email_ok: false },
    });
    expect(result).toEqual({
      ok: false,
      code: 'READY_EMAIL_NOT_CONFIRMED',
      message: expect.any(String),
    });
  });
});
