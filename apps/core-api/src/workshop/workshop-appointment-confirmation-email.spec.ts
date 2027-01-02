import { describe, expect, it } from 'vitest';
import { buildAppointmentConfirmationEmail } from './workshop-appointment-confirmation-email.js';

const base = {
  customer: {
    id: 'c-1',
    contact_email_ok: true,
    email: 'kunde@example.com',
    preferred_language: null,
    type: 'PRIVATE' as const,
    first_name: 'Max',
    last_name: 'Muster',
  },
  visit: {
    orderId: 'order-1',
    vehicle: { make: 'Opel', model: 'Astra', plate: 'W-10037T' },
    reportedIssue: 'Service',
  },
  workshop: {
    name: 'Werkstatt Muster',
    address: 'Hauptstraße 1, 1010 Wien',
    phone: '+43 1 234',
  },
  orderNumber: 'WO-2026-0015',
  startAt: new Date('2026-12-10T09:00:00.000Z'),
  timeZone: 'Europe/Vienna',
  tenantDefaultLocale: 'de' as const,
  now: new Date('2026-12-01T08:00:00.000Z'),
};

function built(overrides: Partial<typeof base> = {}) {
  const result = buildAppointmentConfirmationEmail({ ...base, ...overrides });
  if (!result.ok) throw new Error(result.reason);
  return result.draft;
}

describe('buildAppointmentConfirmationEmail', () => {
  it('names weekday, date, time, vehicle, plate, reason, address and phone (AUT-4132)', () => {
    const draft = built();
    expect(draft.recipientEmail).toBe('kunde@example.com');
    expect(draft.subject).toContain('WO-2026-0015');
    expect(draft.text).toContain(
      [
        'Termin: Donnerstag, 10.12.2026, 10:00 Uhr',
        'Fahrzeug: Opel Astra',
        'Kennzeichen: W-10037T',
        'Anlass: Service',
        '',
        'Werkstatt Muster',
        'Hauptstraße 1, 1010 Wien',
        'Telefon: +43 1 234',
      ].join('\n'),
    );
    expect(draft.text.startsWith('Guten Tag Max Muster,')).toBe(true);
    expect(draft.calendar).toContain('DTSTART:20261210T090000Z');
  });

  it('writes the same facts in English for an English-speaking customer', () => {
    const draft = built({
      customer: { ...base.customer, preferred_language: 'en' as never },
    });
    expect(draft.text).toContain('Appointment: Thursday, 10/12/2026, 10:00');
    expect(draft.text).toContain('Registration: W-10037T');
    expect(draft.text.startsWith('Dear Max Muster,')).toBe(true);
  });

  it('leaves out the lines it has no value for', () => {
    const draft = built({
      visit: {
        orderId: 'order-1',
        vehicle: { make: 'Opel', model: 'Astra', plate: null as never },
        reportedIssue: '',
      },
      workshop: {
        ...base.workshop,
        address: null as never,
        phone: null as never,
      },
    });
    expect(draft.text).not.toMatch(/Kennzeichen|Anlass|Telefon|null/);
  });

  it('names the promised pickup only when there is one', () => {
    expect(built().text).not.toContain('Abholung');
    const withPickup = buildAppointmentConfirmationEmail({
      ...base,
      pickupAt: new Date('2026-12-10T15:00:00.000Z'),
    });
    expect(withPickup.ok && withPickup.draft.text).toContain(
      'Abholung zugesagt: Donnerstag, 10.12.2026, 16:00 Uhr.',
    );
  });

  it.each([
    ['NO_CUSTOMER', { customer: null as never }],
    [
      'EMAIL_NOT_CONFIRMED',
      { customer: { ...base.customer, contact_email_ok: false } },
    ],
    ['EMAIL_MISSING', { customer: { ...base.customer, email: ' ' } }],
    ['EMAIL_INVALID', { customer: { ...base.customer, email: 'a b@c' } }],
  ])('refuses with %s', (code, override) => {
    expect(buildAppointmentConfirmationEmail({ ...base, ...override })).toEqual(
      { ok: false, reason: code },
    );
  });
});
