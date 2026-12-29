import type { DisplayLanguage } from '@prisma/client';
import { createDocumentNumberFormatter } from '../common/format/document-number-format.js';
import { formatLocaleForDisplayLanguage } from '../common/i18n/display-language.js';
import type { InvoiceSnapshot } from '../invoices/invoice-snapshot.js';
import {
  isoDay,
  letterheadBranding,
  plainBranding,
  type TypstBlock,
  type TypstDocument,
} from '../pdf-typst/typst-document.js';
import { knownVehicleYear } from '../vehicle/vehicle-incomplete.util.js';
import {
  buildCheckInAddendaBlocks,
  type CheckInProtocolAddendum,
} from './workshop-check-in-addendum.document.js';
import type { WorkshopCheckInEvidenceSnapshot } from './workshop-check-in-evidence-snapshot.js';
import {
  getWorkshopCheckInProtocolCopy,
  type WorkshopCheckInProtocolCopy,
} from './workshop-check-in-protocol-copy.js';
import type { CheckInProtocolFacts } from './workshop-check-in-protocol-facts.js';
import type { WorkshopCheckInPdfEmbeddedMedia } from './workshop-pdf-check-in.assets.js';
import { getWorkshopCheckInPdfCopy } from './workshop-pdf-check-in-copy.js';
import {
  customerAbsentBlock,
  damageBlocks,
  loadCheckInPictures,
  photoRows,
  subtitle,
} from './workshop-pdf-check-in.document.js';
import { workshopOdometerText } from './workshop-pdf.content.js';

export type WorkshopCheckInProtocolInput = {
  tenantId: string;
  orderNumber: string;
  snapshot: WorkshopCheckInEvidenceSnapshot;
  facts: CheckInProtocolFacts;
  /** False for check-ins signed before the request and commitments were frozen. */
  commitmentsRecorded: boolean;
  embedded: WorkshopCheckInPdfEmbeddedMedia;
  /** Added after completion (AUT-3916); not part of the frozen snapshot. */
  addenda?: CheckInProtocolAddendum[];
  documentLocale: DisplayLanguage;
  branding?: InvoiceSnapshot['branding'];
  logoPng?: Buffer;
};

function lines(values: (string | null | undefined)[]): TypstBlock[] {
  const text = values.filter(Boolean).join('\n');
  return text ? [{ type: 'text', text }] : [];
}

function cityLine(party: {
  address_zip: string | null;
  address_city: string | null;
}): string {
  return [party.address_zip, party.address_city].filter(Boolean).join(' ');
}

function dateTimeFormatter(locale: DisplayLanguage, timeZone: string) {
  const format = new Intl.DateTimeFormat(locale === 'de' ? 'de-AT' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone,
  });
  return (iso: string) => format.format(new Date(iso));
}

function headBlocks(
  { orderNumber, facts }: WorkshopCheckInProtocolInput,
  copy: WorkshopCheckInProtocolCopy,
  date: string,
): TypstBlock[] {
  const { company } = facts;
  return [
    { type: 'title', text: copy.title },
    {
      type: 'columns',
      columns: [
        lines([
          `${copy.orderLabel}: ${orderNumber}`,
          `${copy.dateLabel}: ${date}`,
        ]),
        company
          ? [
              subtitle(company.name),
              ...lines([
                company.address_street,
                cityLine(company),
                company.phone,
                company.email,
              ]),
            ]
          : [],
      ],
    },
  ];
}

function partyBlocks(
  { customer, vehicle }: CheckInProtocolFacts,
  copy: WorkshopCheckInProtocolCopy,
): TypstBlock {
  const year = knownVehicleYear(vehicle.year);
  const vehicleName = [vehicle.make, vehicle.model, year && `(${year})`]
    .filter(Boolean)
    .join(' ');
  return {
    type: 'columns',
    columns: [
      [
        { type: 'section', text: copy.customerTitle },
        subtitle(customer?.name || '—'),
        ...(customer
          ? lines([
              customer.address_street,
              cityLine(customer),
              customer.phone,
              customer.email,
            ])
          : []),
      ],
      [
        { type: 'section', text: copy.vehicleTitle },
        subtitle(vehicleName),
        ...lines([
          vehicle.plate && `${copy.plateLabel}: ${vehicle.plate}`,
          vehicle.vin && `${copy.vinLabel}: ${vehicle.vin}`,
        ]),
      ],
    ],
  };
}

function conditionBlocks({
  snapshot,
  documentLocale,
}: WorkshopCheckInProtocolInput): TypstBlock[] {
  const copy = getWorkshopCheckInPdfCopy(documentLocale, 'localized');
  const { exterior_notes, interior_notes, tyre_season } = snapshot.condition;
  const rows = [
    {
      label: copy.odometerLabel,
      value:
        snapshot.odometer === null
          ? copy.notReadable
          : workshopOdometerText(snapshot.odometer),
    },
    {
      label: copy.fuelLevelLabel,
      value:
        snapshot.fuel_level === null
          ? copy.notReadable
          : `${snapshot.fuel_level}%`,
    },
    {
      label: copy.tyreSeasonLabel,
      value: copy.tyreSeasonLabelValue(tyre_season),
    },
    { label: copy.keyCountLabel, value: String(snapshot.key_count) },
    { label: copy.itemsLeftLabel, value: snapshot.items_left || '—' },
    {
      label: copy.warningLightsLabel,
      value: snapshot.warning_lights.join(', ') || '—',
    },
    ...(exterior_notes
      ? [{ label: copy.exteriorNotesLabel, value: exterior_notes }]
      : []),
    ...(interior_notes
      ? [{ label: copy.interiorNotesLabel, value: interior_notes }]
      : []),
  ];
  return [
    { type: 'section', text: copy.conditionTitle },
    { type: 'fields', rows, label_width_mm: 55 },
  ];
}

function commitmentBlocks(
  { facts, documentLocale }: WorkshopCheckInProtocolInput,
  copy: WorkshopCheckInProtocolCopy,
): TypstBlock[] {
  const dateTime = dateTimeFormatter(documentLocale, facts.time_zone);
  const money = createDocumentNumberFormatter(
    formatLocaleForDisplayLanguage(documentLocale),
  );
  const loaner = facts.loaner
    ? `${[facts.loaner.name, facts.loaner.plate].filter(Boolean).join(' · ')}, ${dateTime(facts.loaner.planned_from)} – ${dateTime(facts.loaner.planned_to)}`
    : copy.noLoaner;
  return [
    { type: 'section', text: copy.commitmentsTitle },
    {
      type: 'fields',
      label_width_mm: 55,
      rows: [
        {
          label: copy.pickupLabel,
          value: facts.pickup_promised_at
            ? dateTime(facts.pickup_promised_at)
            : '—',
        },
        { label: copy.callbackLabel, value: facts.callback_phone || '—' },
        {
          label: copy.approvalLimitLabel,
          value:
            facts.approval_limit_cents === null
              ? '—'
              : money.formatAmount(facts.approval_limit_cents / 100),
        },
        { label: copy.loanerLabel, value: loaner },
      ],
    },
  ];
}

/** The signature, or "customer not present" in its place (AUT-3913). */
function confirmationBlocks(
  { snapshot, documentLocale }: WorkshopCheckInProtocolInput,
  image: string | null,
  completedAt: string,
): TypstBlock[] {
  const copy = getWorkshopCheckInPdfCopy(documentLocale, 'localized');
  if (snapshot.customer_absent) {
    return [customerAbsentBlock(snapshot.customer_absent, copy, completedAt)];
  }
  if (!snapshot.signature || !image) return [];
  const { signed_by_name, acknowledgement_text } = snapshot.signature;
  return [
    {
      type: 'keep',
      blocks: [
        subtitle(copy.signatureTitle),
        {
          type: 'box',
          blocks: [
            { type: 'text', text: acknowledgement_text, style: 'small' },
          ],
        },
        {
          type: 'signature',
          image,
          caption: `${copy.signedByLabel}: ${signed_by_name}\n${copy.signedAtLabel}: ${completedAt}`,
        },
      ],
    },
  ];
}

/**
 * The customer copy of the Annahme (AUT-3907). The record itself is built only from the frozen snapshot: no
 * internal notes, no tasks, no checklist and no internal-document badge. Addenda follow it, apart (AUT-3916).
 */
export async function buildWorkshopCheckInProtocolDocument(
  input: WorkshopCheckInProtocolInput,
): Promise<TypstDocument> {
  const { snapshot, facts, documentLocale, branding } = input;
  const copy = getWorkshopCheckInProtocolCopy(documentLocale);
  const checkInCopy = getWorkshopCheckInPdfCopy(documentLocale, 'localized');
  const { images, photos, signature, unattached } =
    await loadCheckInPictures(input);
  const loosePhotos = photoRows(unattached.map((id) => photos[id]));
  // Without the customer (AUT-3913) there is no signature time.
  const frozenAt = snapshot.signature?.signed_at ?? snapshot.completed_at;
  const completedAt = dateTimeFormatter(
    documentLocale,
    facts.time_zone,
  )(frozenAt);
  const addenda = await buildCheckInAddendaBlocks(input.addenda ?? [], {
    copy,
    documentLocale,
    dateTime: dateTimeFormatter(documentLocale, facts.time_zone),
  });
  const title = `${copy.title} ${input.orderNumber}`;
  return {
    logoPng: branding?.logo ? input.logoPng : undefined,
    images: { ...images, ...addenda.images },
    // Frozen on completion: nobody can correct the text any more.
    substituteUnsupported: true,
    snapshot: {
      schema_version: 2,
      tenant_id: input.tenantId,
      locale: documentLocale,
      title,
      issued_on: isoDay(frozenAt),
      footer: { label: title, page_numbers: true },
      watermark: null,
      branding: branding ? letterheadBranding(branding) : plainBranding(),
      blocks: [
        ...headBlocks(input, copy, completedAt),
        partyBlocks(facts, copy),
        ...(input.commitmentsRecorded
          ? [
              { type: 'section', text: copy.requestTitle } as const,
              {
                type: 'text',
                text: facts.customer_request || '—',
              } as const,
            ]
          : []),
        ...conditionBlocks(input),
        ...damageBlocks(input, photos, checkInCopy),
        ...(loosePhotos.length
          ? [subtitle(checkInCopy.photosTitle), ...loosePhotos]
          : []),
        ...(input.commitmentsRecorded ? commitmentBlocks(input, copy) : []),
        ...confirmationBlocks(input, signature, completedAt),
        ...addenda.blocks,
      ],
    },
  };
}
