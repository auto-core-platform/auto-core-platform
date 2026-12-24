import { describe, expect, it } from '@jest/globals';
import {
  buildTyreSwapBookingUrl,
  buildTyreSwapReminderDraft,
  type TyreSwapReminderCustomer,
} from './tyre-swap-reminder.draft.js';

const CUSTOMER: TyreSwapReminderCustomer = {
  id: 'customer-1',
  type: 'PRIVATE',
  email: 'anna@example.test',
  first_name: 'Anna',
  last_name: 'Muster',
  company_name: null,
  salutation: 'MS',
  title: null,
  title_suffix: null,
  letter_salutation: null,
  preferred_language: null,
};

const BASE = {
  customer: CUSTOMER,
  tyreSets: [{ label: 'Winter 205/55 R16', vehiclePlate: 'W-12345A' }],
  sellerName: 'Autohaus Test',
  bookingUrl: 'https://app.example.test/book/shop-ab12?type=type-1',
  tenantDefaultLocale: 'de' as const,
};

describe('buildTyreSwapReminderDraft (AUT-2100)', () => {
  it('writes the set, the plate and the booking link into the German message', () => {
    const draft = buildTyreSwapReminderDraft(BASE);

    expect(draft?.subject).toBe(
      'Erinnerung: Reifenwechsel für Winter 205/55 R16',
    );
    expect(draft?.text).toContain('Sehr geehrte Frau Muster,');
    expect(draft?.text).toContain('Kennzeichen W-12345A');
    expect(draft?.text).toContain(BASE.bookingUrl);
    expect(draft?.recipientEmail).toBe('anna@example.test');
  });

  it('writes the English message for a customer who prefers English', () => {
    const draft = buildTyreSwapReminderDraft({
      ...BASE,
      customer: { ...CUSTOMER, preferred_language: 'en' },
    });

    expect(draft?.subject).toBe('Reminder: tyre change for Winter 205/55 R16');
    expect(draft?.text).toContain('Book your tyre change appointment online');
  });

  it('offers a phone appointment when online booking has no link', () => {
    const draft = buildTyreSwapReminderDraft({ ...BASE, bookingUrl: null });

    expect(draft?.text).not.toContain('/book/');
    expect(draft?.text).toContain('telefonisch');
  });

  it('leaves the plate out when the set has no vehicle', () => {
    const draft = buildTyreSwapReminderDraft({
      ...BASE,
      tyreSets: [{ label: 'Winter 205/55 R16', vehiclePlate: null }],
    });

    expect(draft?.text).not.toContain('Kennzeichen');
  });

  it('lists several sets in one English message', () => {
    const draft = buildTyreSwapReminderDraft({
      ...BASE,
      customer: { ...CUSTOMER, preferred_language: 'en' },
      tyreSets: [
        { label: 'Winter', vehiclePlate: 'W-1A' },
        { label: 'Spare', vehiclePlate: null },
      ],
    });

    expect(draft?.subject).toBe('Reminder: tyre change for 2 tyre sets');
    expect(draft?.text).toContain('- Winter (plate W-1A)\n- Spare');
  });

  it.each([null, '', '   ', 'not-an-address', 'a@b.test, c@d.test'])(
    'returns null for the address %p',
    (email) => {
      expect(
        buildTyreSwapReminderDraft({
          ...BASE,
          customer: { ...CUSTOMER, email },
        }),
      ).toBeNull();
    },
  );
});

describe('buildTyreSwapBookingUrl (AUT-2100)', () => {
  it('points at the booking page with the tyre change type preselected', () => {
    expect(
      buildTyreSwapBookingUrl({
        origin: 'https://app.example.test/',
        publicSlug: 'shop-ab12',
        appointmentTypeId: 'type-1',
      }),
    ).toBe('https://app.example.test/book/shop-ab12?type=type-1');
  });
});
