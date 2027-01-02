import { describe, expect, it } from 'vitest';
import {
  buildLoanerProtocolDocument,
  loanerProtocolParties,
  type LoanerProtocolDocumentInput,
} from './loaner-protocol.document.js';

const terms = {
  version: 2,
  language: 'de' as const,
  text: 'Regeln',
  returnPlace: 'Hof 1',
  deductibleCents: 100_000,
  dailyRateCents: 4_500,
  freeKm: 100,
  pricePerKmCents: 30,
  insuranceNote: null,
};

const input: LoanerProtocolDocumentInput = {
  tenantId: 't1',
  phase: 'HANDOVER',
  locale: 'de',
  timeZone: 'Europe/Vienna',
  terms,
  company: ['Autohaus Muster'],
  vehicle: { name: 'Skoda Fabia', plate: 'W-1' },
  customer: ['Erika Muster'],
  handedOverAt: new Date('2030-03-05T08:00:00.000Z'),
  plannedTo: new Date('2030-03-07T16:00:00.000Z'),
  returnedAt: new Date('2030-03-06T16:00:00.000Z'),
  odometerOut: 1000,
  odometerIn: 1150,
  fuelOut: 80,
  fuelIn: null,
  dailyRateCents: 4_500,
  existingDamages: [{ zone: 'ROOF', note: 'Delle' }],
  newDamages: [],
  handOverNotes: null,
  returnNotes: null,
  signedByName: 'Erika Muster',
  signedAt: new Date('2030-03-05T08:05:00.000Z'),
  signaturePng: Buffer.from('png'),
};

const text = (override: Partial<LoanerProtocolDocumentInput> = {}) =>
  JSON.stringify(
    buildLoanerProtocolDocument({ ...input, ...override }),
    (key, value: unknown) => (key === 'data' ? undefined : value),
  );

describe('buildLoanerProtocolDocument', () => {
  it('states the deductible, the rate and the hand-over facts', () => {
    const document = text();

    expect(document).toContain('Übergabeprotokoll');
    expect(document).toMatch(
      /"type":"title","text":"Selbstbehalt im Schadensfall: €\s1\.000,00 je Schaden"/,
    );
    expect(document).toMatch(/Tagessatz: €\s45,00 pro Tag inkl\. USt/);
    expect(document).toContain('Rückgabe bis');
    expect(document).toContain('Hof 1');
    expect(document).toContain('05.03.2030 09:00');
    expect(document).toContain('1000');
    expect(document).toContain('Delle');
  });

  it('uses the return values and no planned return in the return record', () => {
    const document = text({ phase: 'RETURN' });

    expect(document).toContain('Rückgabeprotokoll');
    expect(document).toContain('1150');
    expect(document).not.toContain('Rückgabe bis');
  });

  // Loan A came back with a dent (a RETURN damage); it is existing damage when B takes the car.
  const fromEarlierReturn = { zone: 'REAR', note: 'Alte Beule' } as const;

  it('lists damage left by an earlier loan as existing on the hand-over record', () => {
    const document = text({ existingDamages: [fromEarlierReturn] });

    expect(document).toContain('Vorhandene Schäden');
    expect(document).toContain('Heck: Alte Beule');
    expect(document).not.toContain('Neu bei Rückgabe');
  });

  it('keeps old and new damage apart on the return record', () => {
    const { blocks } = buildLoanerProtocolDocument({
      ...input,
      phase: 'RETURN',
      existingDamages: [fromEarlierReturn],
      newDamages: [{ zone: 'ROOF', note: 'Neuer Kratzer' }],
    }).snapshot;
    const after = (heading: string) =>
      JSON.stringify(
        blocks[
          blocks.findIndex((b) => b.type === 'section' && b.text === heading) +
            1
        ],
      );

    expect(after('Vorhandene Schäden')).toContain('Alte Beule');
    expect(after('Vorhandene Schäden')).not.toContain('Neuer Kratzer');
    expect(after('Neu bei Rückgabe')).toContain('Neuer Kratzer');
    expect(after('Neu bei Rückgabe')).not.toContain('Alte Beule');
  });

  it('states the rate without a deductible', () => {
    const document = text({ terms: { ...terms, deductibleCents: null } });

    expect(document).not.toContain('Selbstbehalt');
    expect(document).toMatch(/Tagessatz: €\s45,00 pro Tag inkl\. USt/);
  });

  it('states the rate of the booking without approved terms', () => {
    expect(text({ terms: null, dailyRateCents: 3_900 })).toMatch(
      /Tagessatz: €\s39,00 pro Tag inkl\. USt/,
    );
    expect(text({ terms: null, dailyRateCents: 0 })).toContain(
      'Kostenlose Leihe',
    );
    expect(text({ terms: null, dailyRateCents: null })).toContain(
      'Tagessatz: —',
    );
  });

  it('works in English without approved terms', () => {
    const document = text({ locale: 'en', terms: null });

    expect(document).toContain('Handover record');
    expect(document).toContain('No loan terms approved.');
    expect(document).not.toContain('Deductible in case of damage');
  });
});

describe('loanerProtocolParties', () => {
  const address = {
    address_street: null,
    address_zip: '1010',
    address_city: 'Wien',
  };

  it('falls back to the fleet name and the company name', () => {
    const parties = loanerProtocolParties({
      company: { ...address, name: 'Autohaus', phone: null },
      vehicle: null,
      displayName: 'Pool 1',
      customer: {
        ...address,
        first_name: null,
        last_name: null,
        company_name: 'Muster GmbH',
      },
    });

    expect(parties).toEqual({
      company: ['Autohaus', '1010 Wien'],
      vehicle: { name: 'Pool 1', plate: null },
      customer: ['Muster GmbH', '1010 Wien'],
    });
  });
});
