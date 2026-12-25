import { DOCUMENT_BRAND_DECORATIVE_TEXT_MAX_CODE_POINTS } from '../../document-branding/document-branding-limits.js';
import {
  isoDay,
  letterheadBranding,
  type TypstBlock,
  type TypstDocument,
} from '../../pdf-typst/typst-document.js';
import {
  formatDeDay,
  formatDeEuro,
  kaufvertragColors,
} from '../kaufvertrag/kaufvertrag-pdf.content.js';
import {
  ANKAUFVERTRAG_TEXTS,
  type AnkaufvertragText,
} from './ankaufvertrag-text.js';
import type {
  AnkaufvertragParty,
  AnkaufvertragSnapshot,
} from './ankaufvertrag-snapshot.js';

const PAYMENT_WAY_LABELS = {
  BANK_TRANSFER: 'Überweisung',
  CASH: 'Barzahlung',
} as const;

function partyLines(party: AnkaufvertragParty, homeCountry: string): string[] {
  return [
    party.address_street,
    [party.address_zip, party.address_city].filter(Boolean).join(' '),
    party.address_country === homeCountry ? null : party.address_country,
    party.vat_id ? `UID/USt-IdNr.: ${party.vat_id}` : null,
  ].filter((line): line is string => Boolean(line));
}

function partyColumn(
  heading: string,
  name: string,
  lines: string[],
): TypstBlock[] {
  return [
    { type: 'section', text: heading },
    { type: 'text', text: name, style: 'strong' },
    { type: 'text', text: lines.join('\n') },
  ];
}

function partiesBlock(snapshot: AnkaufvertragSnapshot): TypstBlock {
  const { seller, buyer, country } = snapshot;
  const registration = buyer.registration_number
    ? [`Firmenbuch/Handelsregister: ${buyer.registration_number}`]
    : [];
  return {
    type: 'columns',
    columns: [
      partyColumn('Verkäufer', seller.name, [
        ...partyLines(seller, country),
        seller.business ? 'Unternehmer' : 'Privatperson',
      ]),
      partyColumn('Käufer', buyer.name, [
        ...partyLines(buyer, country),
        ...registration,
      ]),
    ],
  };
}

function vehicleRows(
  snapshot: AnkaufvertragSnapshot,
  text: AnkaufvertragText,
): { label: string; value: string }[] {
  const { vehicle } = snapshot;
  return [
    { label: 'Marke / Modell', value: `${vehicle.make} ${vehicle.model}` },
    // Year 0 means unknown (imported cars).
    { label: 'Baujahr', value: vehicle.year > 0 ? String(vehicle.year) : '–' },
    { label: text.vinLabel, value: vehicle.vin },
    { label: text.plateLabel, value: vehicle.plate || '–' },
    {
      label: text.firstRegistrationLabel,
      value: vehicle.first_registration_date
        ? formatDeDay(vehicle.first_registration_date)
        : '–',
    },
    {
      label: 'Kilometerstand',
      value: `${vehicle.mileage.toLocaleString('de-DE')} km`,
    },
    { label: 'Farbe', value: vehicle.color || '–' },
  ];
}

function declarationBlocks(
  snapshot: AnkaufvertragSnapshot,
  text: AnkaufvertragText,
): TypstBlock[] {
  const { seller, loan } = snapshot;
  return [
    { type: 'section', text: 'Erklärungen des Verkäufers' },
    {
      type: 'text',
      text: seller.business ? text.ownershipBusiness : text.ownershipPrivate,
    },
    {
      type: 'text',
      text: loan
        ? text.loan(loan.bank, formatDeEuro(loan.amount_eur))
        : text.noLoan,
    },
    {
      type: 'fields',
      label_width_mm: 55,
      rows: [
        {
          label: text.accidentsLabel,
          value: snapshot.known_accidents || text.noneKnown,
        },
        {
          label: text.defectsLabel,
          value: snapshot.known_defects || text.noneKnown,
        },
      ],
    },
    { type: 'text', text: text.completeness },
  ];
}

function signatureBlock(): TypstBlock {
  const field = (caption: string): TypstBlock[] => [
    { type: 'signature', image: null, caption },
  ];
  return {
    type: 'keep',
    blocks: [
      { type: 'gap', mm: 8 },
      { type: 'text', text: 'Ort, Datum: ______________________________' },
      { type: 'gap', mm: 6 },
      { type: 'columns', columns: [field('Verkäufer'), field('Käufer')] },
    ],
  };
}

function documentBranding(snapshot: AnkaufvertragSnapshot) {
  const headerText = [...snapshot.buyer.name]
    .slice(0, DOCUMENT_BRAND_DECORATIVE_TEXT_MAX_CODE_POINTS)
    .join('');
  const colors = kaufvertragColors(snapshot);
  return letterheadBranding({
    tokens: {
      primary_color: colors.primary,
      secondary_color: colors.secondary,
      header_band: 'none',
      footer_band: 'none',
      header_text: headerText,
      footer_text: '',
    },
    logo: snapshot.branding.logo,
  });
}

/** The frozen contract facts as a document; nothing outside the snapshot is read. The contract is German. */
export function buildAnkaufvertragDocument(
  tenantId: string,
  snapshot: AnkaufvertragSnapshot,
  logoPng: Buffer | undefined,
): TypstDocument {
  const text = ANKAUFVERTRAG_TEXTS[snapshot.country];
  return {
    logoPng: snapshot.branding.logo ? logoPng : undefined,
    snapshot: {
      schema_version: 2,
      tenant_id: tenantId,
      locale: 'de',
      title: snapshot.purchase_number,
      // Only the PDF creation date; the signing date is written by hand.
      issued_on: isoDay(snapshot.branding.resolved_at),
      footer: {
        label: `${snapshot.buyer.name.slice(0, 200)} · Vertrag ${snapshot.purchase_number}`,
        page_numbers: true,
      },
      watermark: null,
      branding: documentBranding(snapshot),
      blocks: [
        { type: 'title', text: text.title },
        {
          type: 'text',
          text: `Vertragsnummer ${snapshot.purchase_number}`,
          style: 'muted',
        },
        partiesBlock(snapshot),
        { type: 'section', text: 'Fahrzeug' },
        {
          type: 'fields',
          rows: vehicleRows(snapshot, text),
          label_width_mm: 55,
        },
        { type: 'section', text: 'Kaufpreis und Zahlung' },
        {
          type: 'fields',
          label_width_mm: 55,
          rows: [
            { label: 'Kaufpreis', value: formatDeEuro(snapshot.price_eur) },
            {
              label: 'Zahlungsart',
              value: PAYMENT_WAY_LABELS[snapshot.payment_way],
            },
          ],
        },
        ...declarationBlocks(snapshot, text),
        { type: 'section', text: 'Übergabe' },
        {
          type: 'fields',
          label_width_mm: 55,
          rows: [
            { label: 'Anzahl Schlüssel', value: String(snapshot.key_count) },
            {
              label: text.papersLabel,
              value: snapshot.handed_over_documents || '–',
            },
          ],
        },
        signatureBlock(),
      ],
    },
  };
}
