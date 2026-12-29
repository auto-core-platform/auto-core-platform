import {
  buildAppointmentConfirmationEmail,
  formatAppointmentLabel,
} from './workshop-appointment-confirmation-email.js';

const base = {
  customer: {
    id: 'c-1',
    contact_email_ok: true,
    email: 'kunde@example.com',
    preferred_language: null,
  },
  vehicle: { make: 'VW', model: 'Golf' },
  sellerName: 'Werkstatt Muster',
  orderNumber: 'WO-2026-0015',
  startAt: new Date('2026-12-09T08:30:00.000Z'),
  timeZone: 'Europe/Vienna',
  tenantDefaultLocale: 'de' as const,
};

describe('buildAppointmentConfirmationEmail', () => {
  it('renders the appointment in the site time zone for the customer', () => {
    const result = buildAppointmentConfirmationEmail(base);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.draft.recipientEmail).toBe('kunde@example.com');
    expect(result.draft.subject).toContain('WO-2026-0015');
    expect(result.draft.text).toContain('09.12.2026, 09:30');
    expect(result.draft.text).toContain('VW Golf');
  });

  it('names the promised pickup only when there is one', () => {
    const without = buildAppointmentConfirmationEmail(base);
    const withPickup = buildAppointmentConfirmationEmail({
      ...base,
      pickupAt: new Date('2026-12-09T15:00:00.000Z'),
    });
    expect(without.ok && without.draft.text).not.toContain('Abholung');
    expect(withPickup.ok && withPickup.draft.text).toContain(
      'Abholung zugesagt: 09.12.2026, 16:00.',
    );
  });

  it('formats the label per document locale', () => {
    expect(
      formatAppointmentLabel(base.startAt, 'Europe/Vienna', 'en'),
    ).toContain('09:30');
  });

  it.each([
    ['NO_CUSTOMER', { customer: null }],
    [
      'EMAIL_NOT_CONFIRMED',
      { customer: { ...base.customer, contact_email_ok: false } },
    ],
    ['EMAIL_MISSING', { customer: { ...base.customer, email: ' ' } }],
    ['EMAIL_INVALID', { customer: { ...base.customer, email: 'a b@c' } }],
  ])('refuses with %s', (code, override) => {
    expect(buildAppointmentConfirmationEmail({ ...base, ...override })).toEqual(
      {
        ok: false,
        reason: code,
      },
    );
  });
});
