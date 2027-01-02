import { describe, expect, it } from '@jest/globals';
import type { RepairOrderSnapshot } from './workshop-repair-order.content.js';
import { buildRepairOrderDocument } from './workshop-repair-order.document.js';

const snapshot: RepairOrderSnapshot = {
  schema_version: 1,
  locale: 'de',
  time_zone: 'Europe/Vienna',
  order_number: 'WO-1',
  company: {
    name: 'Autohaus Muster',
    address_street: 'Werkstr. 1',
    address_zip: '1010',
    address_city: 'Wien',
    phone: null,
    email: null,
  },
  customer: {
    name: 'Eva Berger',
    address_street: null,
    address_zip: null,
    address_city: null,
    phone: '+43 1 234',
    email: null,
    preferred_language: 'de',
  },
  payer: null,
  vehicle: {
    make: 'VW',
    model: 'Golf',
    plate: 'W-1AB',
    vin: 'VIN123',
    mileage: 12000,
  },
  reported_issue: 'Bremse quietscht',
  tasks: [{ id: 'k1', title: 'Bremsen prüfen' }],
  price: {
    mode: 'UPPER_LIMIT',
    lines_total_gross_cents: null,
    upper_limit_cents: 45000,
  },
  wished_date: '2026-03-05',
  terms: { version: 2, body: 'Eigene Bedingungen' },
  order_limit_cents: null,
};

const build = (
  patch: Partial<RepairOrderSnapshot> = {},
  signed: boolean = true,
) =>
  buildRepairOrderDocument({
    tenantId: 't1',
    snapshot: { ...snapshot, ...patch },
    signature: signed
      ? { png: Buffer.from('png'), signedByName: 'Eva Berger' }
      : null,
    issuedAt: new Date('2026-03-01T11:00:00.000Z'),
  });

const text = (patch?: Partial<RepairOrderSnapshot>, signed?: boolean) =>
  JSON.stringify(build(patch, signed).snapshot).replaceAll('\u00a0', ' ');

describe('buildRepairOrderDocument (AUT-4909)', () => {
  it('prints customer, vehicle, tasks, limit, terms and signature', () => {
    const out = text();
    for (const part of [
      'Reparaturauftrag',
      'Eva Berger',
      'Kennzeichen: W-1AB',
      'VIN123',
      'Bremse quietscht',
      'Bremsen prüfen',
      'Kostenobergrenze inkl. USt.: € 450,00',
      '05.03.2026',
      'Bedingungen (Version 2)',
      'Eigene Bedingungen',
      'Unterschrieben von: Eva Berger',
    ]) {
      expect(out).toContain(part);
    }
    expect(Object.keys(build().images ?? {})).toEqual(['signature.png']);
  });

  it('prints no terms section without a text', () => {
    expect(text({ terms: null })).not.toContain('Bedingungen');
  });

  it('prints a payer who differs from the customer', () => {
    expect(
      text({ payer: { ...snapshot.customer!, name: 'Fuhrpark GmbH' } }),
    ).toContain('Rechnung an');
  });

  it('formats the wished date and the mileage in the language of the document', () => {
    const out = text({ locale: 'en' });
    expect(out).toContain('5 Mar 2026');
    expect(out).toContain('Mileage: 12,000 km');
  });

  it('leaves the signature line blank on the sheet for paper', () => {
    const out = text({}, false);
    expect(out).toContain('Datum, Unterschrift Kunde');
    expect(out).not.toContain('Unterschrieben von');
  });

  it('prints the price of the lines or "by effort" in English', () => {
    expect(
      text({
        locale: 'en',
        price: {
          mode: 'LINES',
          lines_total_gross_cents: 12345,
          upper_limit_cents: null,
        },
      }),
    ).toContain('Price of the entered items incl. VAT: €123.45');
    expect(
      text({
        locale: 'en',
        price: {
          mode: 'BY_EFFORT',
          lines_total_gross_cents: null,
          upper_limit_cents: null,
        },
      }),
    ).toContain('Billed according to effort');
  });
});
