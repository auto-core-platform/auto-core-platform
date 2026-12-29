import type { LoanerDamageZone, LoanerProtocolPhase } from '@prisma/client';
import {
  isoDay,
  plainBranding,
  type TypstBlock,
  type TypstDocument,
} from '../pdf-typst/typst-document.js';
import { siteClock } from '../staff-task/staff-task.time.js';
import {
  formatTermsMoney,
  type LoanerTermsSnapshot,
} from './loaner-terms.helpers.js';

type LoanerProtocolDamage = { zone: LoanerDamageZone; note: string };

export type LoanerProtocolDocumentInput = {
  tenantId: string;
  phase: LoanerProtocolPhase;
  locale: 'de' | 'en';
  timeZone: string;
  terms: LoanerTermsSnapshot | null;
  company: string[];
  vehicle: { name: string; plate: string | null };
  customer: string[];
  handedOverAt: Date | null;
  plannedTo: Date;
  returnedAt: Date | null;
  odometerOut: number | null;
  odometerIn: number | null;
  fuelOut: number | null;
  fuelIn: number | null;
  dailyRateCents: number | null;
  /** Damage known when the car was handed over, including what earlier loans left behind. */
  existingDamages: LoanerProtocolDamage[];
  /** Damage found at the return of this loan; printed on the return record only. */
  newDamages: LoanerProtocolDamage[];
  handOverNotes: string | null;
  returnNotes: string | null;
  signedByName: string;
  signedAt: Date;
  signaturePng: Buffer;
};

const COPY = {
  de: {
    title: { HANDOVER: 'Übergabeprotokoll', RETURN: 'Rückgabeprotokoll' },
    deductible: 'Selbstbehalt im Schadensfall',
    perDamage: 'je Schaden',
    rate: 'Tagessatz',
    free: 'Kostenlose Leihe',
    perDay: 'pro Tag inkl. USt',
    freeKm: 'km frei, danach',
    perKm: 'je km',
    handover: 'Übergabe',
    returnBy: 'Rückgabe bis',
    returned: 'Rückgabe',
    place: 'Rückgabeort',
    km: 'Kilometerstand',
    fuel: 'Tankstand',
    damages: 'Vorhandene Schäden',
    newDamages: 'Neu bei Rückgabe',
    none: 'Keine erfasst',
    terms: 'Leihbedingungen (Version',
    insurance: 'Versicherung',
    noTerms: 'Keine Leihbedingungen freigegeben.',
    ack: (amount: string) =>
      `Ich wurde auf den Selbstbehalt von ${amount} hingewiesen.`,
    signature: 'Unterschrift',
  },
  en: {
    title: { HANDOVER: 'Handover record', RETURN: 'Return record' },
    deductible: 'Deductible in case of damage',
    perDamage: 'per damage',
    rate: 'Daily rate',
    free: 'Free loan',
    perDay: 'per day incl. VAT',
    freeKm: 'km included, then',
    perKm: 'per km',
    handover: 'Handover',
    returnBy: 'Return by',
    returned: 'Returned',
    place: 'Return location',
    km: 'Odometer',
    fuel: 'Fuel',
    damages: 'Existing damage',
    newDamages: 'New at return',
    none: 'None recorded',
    terms: 'Loan terms (version',
    insurance: 'Insurance',
    noTerms: 'No loan terms approved.',
    ack: (amount: string) => `I was told about the deductible of ${amount}.`,
    signature: 'Signature',
  },
} as const;

const ZONES: Record<'de' | 'en', Record<LoanerDamageZone, string>> = {
  de: {
    FRONT: 'Front',
    FRONT_LEFT: 'Vorne links',
    FRONT_RIGHT: 'Vorne rechts',
    LEFT: 'Links',
    RIGHT: 'Rechts',
    REAR: 'Heck',
    REAR_LEFT: 'Hinten links',
    REAR_RIGHT: 'Hinten rechts',
    ROOF: 'Dach',
    GLASS: 'Scheiben',
    WHEELS: 'Räder',
    INTERIOR: 'Innenraum',
  },
  en: {
    FRONT: 'Front',
    FRONT_LEFT: 'Front left',
    FRONT_RIGHT: 'Front right',
    LEFT: 'Left',
    RIGHT: 'Right',
    REAR: 'Rear',
    REAR_LEFT: 'Rear left',
    REAR_RIGHT: 'Rear right',
    ROOF: 'Roof',
    GLASS: 'Glass',
    WHEELS: 'Wheels',
    INTERIOR: 'Interior',
  },
};

type Copy = (typeof COPY)['de' | 'en'];

type Text = string | null | undefined;

const present = (values: Text[]): string[] =>
  values.filter((value): value is string => Boolean(value));

const joined = (values: Text[]): string => present(values).join(' ');

/** Company, vehicle and borrower as printed in the head of a record. */
export function loanerProtocolParties(source: {
  company: {
    name: string;
    address_street: Text;
    address_zip: Text;
    address_city: Text;
    phone: Text;
  };
  vehicle: { make: Text; model: Text; plate: Text } | null;
  displayName: string;
  customer: {
    first_name: Text;
    last_name: Text;
    company_name: Text;
    address_street: Text;
    address_zip: Text;
    address_city: Text;
  };
}) {
  const { company, vehicle, customer } = source;
  return {
    company: present([
      company.name,
      company.address_street,
      joined([company.address_zip, company.address_city]),
      company.phone,
    ]),
    vehicle: {
      name: joined([vehicle?.make, vehicle?.model]) || source.displayName,
      plate: vehicle?.plate ?? null,
    },
    customer: present([
      joined([customer.first_name, customer.last_name]) ||
        customer.company_name,
      customer.address_street,
      joined([customer.address_zip, customer.address_city]),
    ]),
  };
}

function dateTime(value: Date, input: LoanerProtocolDocumentInput): string {
  const clock = siteClock(input.timeZone, value);
  const day =
    input.locale === 'de'
      ? clock.day.split('-').reverse().join('.')
      : clock.day;
  return `${day} ${clock.time}`;
}

/** The agreed rate of the loan: as frozen with the terms, else the one stored on the booking. */
function rateText(input: LoanerProtocolDocumentInput, copy: Copy): string {
  const { terms, locale } = input;
  const cents = terms ? terms.dailyRateCents : input.dailyRateCents;
  if (cents === null) return `${copy.rate}: —`;
  if (cents === 0) return copy.free;
  const language = terms?.language ?? locale;
  const rate = `${copy.rate}: ${formatTermsMoney(cents, language)} ${copy.perDay}`;
  if (!terms?.freeKm || !terms.pricePerKmCents) return rate;
  return `${rate}, ${terms.freeKm} ${copy.freeKm} ${formatTermsMoney(terms.pricePerKmCents, language)} ${copy.perKm}`;
}

/** The deductible stands large at the top of page 1. */
function deductibleBlocks(
  terms: LoanerTermsSnapshot | null,
  copy: Copy,
): TypstBlock[] {
  if (!terms?.deductibleCents) return [];
  return [
    {
      type: 'box',
      blocks: [
        {
          type: 'title',
          text: `${copy.deductible}: ${formatTermsMoney(terms.deductibleCents, terms.language)} ${copy.perDamage}`,
        },
      ],
    },
  ];
}

/** What differs between the two records: time, odometer, fuel and the planned return. */
function phaseFacts(input: LoanerProtocolDocumentInput, copy: Copy) {
  if (input.phase === 'RETURN') {
    return {
      label: copy.returned,
      at: input.returnedAt,
      km: input.odometerIn,
      fuel: input.fuelIn,
      planned: [],
    };
  }
  return {
    label: copy.handover,
    at: input.handedOverAt,
    km: input.odometerOut,
    fuel: input.fuelOut,
    planned: [
      { label: copy.returnBy, value: dateTime(input.plannedTo, input) },
    ],
  };
}

function factRows(input: LoanerProtocolDocumentInput, copy: Copy) {
  const { label, at, km, fuel, planned } = phaseFacts(input, copy);
  const place = input.terms?.returnPlace;
  return [
    { label, value: at ? dateTime(at, input) : '—' },
    ...planned,
    { label: copy.km, value: km == null ? '—' : String(km) },
    { label: copy.fuel, value: fuel == null ? '—' : `${fuel} %` },
    ...(place ? [{ label: copy.place, value: place }] : []),
  ];
}

function damageSection(
  heading: string,
  damages: LoanerProtocolDamage[],
  notes: string | null,
  input: LoanerProtocolDocumentInput,
  copy: Copy,
): TypstBlock[] {
  const lines = damages.map(
    (damage) => `• ${ZONES[input.locale][damage.zone]}: ${damage.note}`,
  );
  if (notes) lines.push(notes);
  return [
    { type: 'section', text: heading },
    { type: 'text', text: lines.join('\n') || copy.none },
  ];
}

function damageBlocks(
  input: LoanerProtocolDocumentInput,
  copy: Copy,
): TypstBlock[] {
  const existing = damageSection(
    copy.damages,
    input.existingDamages,
    input.handOverNotes,
    input,
    copy,
  );
  if (input.phase !== 'RETURN') return existing;
  return [
    ...existing,
    ...damageSection(
      copy.newDamages,
      input.newDamages,
      input.returnNotes,
      input,
      copy,
    ),
  ];
}

function termsBlocks(
  terms: LoanerTermsSnapshot | null,
  copy: Copy,
): TypstBlock[] {
  if (!terms) return [{ type: 'text', text: copy.noTerms }];
  return [
    { type: 'section', text: `${copy.terms} ${terms.version})` },
    ...terms.text
      .split(/\n{2,}/)
      .filter((paragraph) => paragraph.trim())
      .map((text): TypstBlock => ({ type: 'text', text, style: 'small' })),
    ...(terms.insuranceNote
      ? [
          {
            type: 'text',
            text: `${copy.insurance}: ${terms.insuranceNote}`,
            style: 'small',
          } satisfies TypstBlock,
        ]
      : []),
  ];
}

export function buildLoanerProtocolDocument(
  input: LoanerProtocolDocumentInput,
): TypstDocument {
  const copy = COPY[input.locale];
  const { terms } = input;
  const title = copy.title[input.phase];
  const blocks: TypstBlock[] = [
    { type: 'title', text: title, aside: input.vehicle.plate ?? undefined },
    { type: 'text', text: input.company.join('\n'), style: 'muted' },
    ...deductibleBlocks(terms, copy),
    { type: 'text', text: rateText(input, copy) },
    {
      type: 'columns',
      columns: [
        [{ type: 'text', text: input.customer.join('\n') }],
        [{ type: 'text', text: input.vehicle.name }],
      ],
    },
    { type: 'fields', rows: factRows(input, copy) },
    ...damageBlocks(input, copy),
    ...termsBlocks(terms, copy),
    ...(input.phase === 'HANDOVER' && terms?.deductibleCents
      ? [
          {
            type: 'checklist',
            items: [
              {
                label: copy.ack(
                  formatTermsMoney(terms.deductibleCents, terms.language),
                ),
                checked: true,
              },
            ],
          } satisfies TypstBlock,
        ]
      : []),
    {
      type: 'signature',
      image: 'signature.png',
      caption: `${copy.signature}: ${input.signedByName}, ${dateTime(input.signedAt, input)}`,
    },
  ];
  return {
    snapshot: {
      schema_version: 2,
      tenant_id: input.tenantId,
      locale: input.locale,
      title,
      issued_on: isoDay(input.signedAt),
      footer: { label: title, page_numbers: true },
      watermark: null,
      branding: plainBranding(),
      blocks,
    },
    images: { 'signature.png': input.signaturePng },
    substituteUnsupported: true,
  };
}
