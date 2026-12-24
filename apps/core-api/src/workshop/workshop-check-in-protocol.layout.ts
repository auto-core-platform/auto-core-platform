import type { DisplayLanguage } from '@prisma/client';
import { createDocumentNumberFormatter } from '../common/format/document-number-format.js';
import { formatLocaleForDisplayLanguage } from '../common/i18n/display-language.js';
import {
  buildBasePdfStyles,
  type EscapeHtml,
} from '../common/pdf/pdf-layout.js';
import { knownVehicleYear } from '../vehicle/vehicle-incomplete.util.js';
import type { WorkshopCheckInEvidenceSnapshot } from './workshop-check-in-evidence-snapshot.js';
import type { CheckInProtocolFacts } from './workshop-check-in-protocol-facts.js';
import {
  getWorkshopCheckInProtocolCopy,
  type WorkshopCheckInProtocolCopy,
} from './workshop-check-in-protocol-copy.js';
import { getWorkshopCheckInPdfCopy } from './workshop-pdf-check-in-copy.js';
import type { WorkshopCheckInPdfEmbeddedMedia } from './workshop-pdf-check-in.assets.js';
import {
  buildCheckInDamageMarkersHtml,
  buildCheckInUnattachedPhotosHtml,
  buildWorkshopCheckInSectionStyles,
} from './workshop-pdf-check-in.layout.js';

export type WorkshopCheckInProtocolDocument = {
  orderNumber: string;
  snapshot: WorkshopCheckInEvidenceSnapshot;
  facts: CheckInProtocolFacts;
  /** False for check-ins signed before the request and commitments were frozen. */
  commitmentsRecorded: boolean;
  embedded: WorkshopCheckInPdfEmbeddedMedia;
  documentLocale: DisplayLanguage;
};

const buildProtocolStyles = (): string => `
  ${buildBasePdfStyles()}
  ${buildWorkshopCheckInSectionStyles()}
  h1 { font-size: 22px; margin: 0 0 4px; }
  h2 { font-size: 12px; text-transform: uppercase; letter-spacing: 0.4px; color: #374151; margin: 18px 0 8px; }
  .protocol-head { display: flex; justify-content: space-between; gap: 24px; border-bottom: 2px solid #e5e7eb; padding-bottom: 12px; }
  .protocol-company { text-align: right; font-size: 11px; }
  .protocol-rows div { margin-bottom: 2px; }
`;

function line(label: string, value: string, escape: EscapeHtml): string {
  return `<div>${label}: <strong>${escape(value)}</strong></div>`;
}

function textLine(value: string | null, escape: EscapeHtml): string {
  return value ? `<div>${escape(value)}</div>` : '';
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

function buildHead(
  input: WorkshopCheckInProtocolDocument,
  copy: WorkshopCheckInProtocolCopy,
  date: string,
  escape: EscapeHtml,
): string {
  const company = input.facts.company;
  const companyHtml = company
    ? `<div class="protocol-company">
        <div style="font-weight: 700;">${escape(company.name)}</div>
        ${textLine(company.address_street, escape)}
        ${textLine(cityLine(company), escape)}
        ${textLine(company.phone, escape)}
        ${textLine(company.email, escape)}
      </div>`
    : '';
  return `
    <div class="protocol-head">
      <div>
        <h1>${copy.title}</h1>
        <div>${copy.orderLabel}: ${escape(input.orderNumber)}</div>
        <div>${copy.dateLabel}: ${escape(date)}</div>
      </div>
      ${companyHtml}
    </div>`;
}

function buildParties(
  facts: CheckInProtocolFacts,
  copy: WorkshopCheckInProtocolCopy,
  escape: EscapeHtml,
): string {
  const { customer, vehicle } = facts;
  const year = knownVehicleYear(vehicle.year);
  const vehicleName = [vehicle.make, vehicle.model, year && `(${year})`]
    .filter(Boolean)
    .join(' ');
  const customerHtml = customer
    ? `<div style="font-weight: 600;">${escape(customer.name)}</div>
       ${textLine(customer.address_street, escape)}
       ${textLine(cityLine(customer), escape)}
       ${textLine(customer.phone, escape)}
       ${textLine(customer.email, escape)}`
    : '<div>—</div>';
  return `
    <div class="check-in-grid">
      <div><h2>${copy.customerTitle}</h2>${customerHtml}</div>
      <div>
        <h2>${copy.vehicleTitle}</h2>
        <div style="font-weight: 600;">${escape(vehicleName)}</div>
        ${vehicle.plate ? line(copy.plateLabel, vehicle.plate, escape) : ''}
        ${vehicle.vin ? line(copy.vinLabel, vehicle.vin, escape) : ''}
      </div>
    </div>`;
}

function buildRequest(
  input: WorkshopCheckInProtocolDocument,
  copy: WorkshopCheckInProtocolCopy,
  escape: EscapeHtml,
): string {
  if (!input.commitmentsRecorded) return '';
  return `
    <h2>${copy.requestTitle}</h2>
    <div style="white-space: pre-wrap;">${escape(input.facts.customer_request || '—')}</div>`;
}

function buildCondition(
  input: WorkshopCheckInProtocolDocument,
  escape: EscapeHtml,
): string {
  const copy = getWorkshopCheckInPdfCopy(input.documentLocale, 'localized');
  const { snapshot, embedded } = input;
  const markers = buildCheckInDamageMarkersHtml(
    snapshot,
    embedded,
    escape,
    copy,
  );
  const photos = buildCheckInUnattachedPhotosHtml(snapshot, embedded);
  const { exterior_notes, interior_notes, tyre_season } = snapshot.condition;
  return `
    <h2>${copy.conditionTitle}</h2>
    <div class="protocol-rows">
      ${line(copy.odometerLabel, `${new Intl.NumberFormat('de-AT').format(snapshot.odometer)} km`, escape)}
      ${line(copy.fuelLevelLabel, `${snapshot.fuel_level}%`, escape)}
      ${line(copy.tyreSeasonLabel, copy.tyreSeasonLabelValue(tyre_season), escape)}
      ${line(copy.keyCountLabel, String(snapshot.key_count), escape)}
      ${line(copy.itemsLeftLabel, snapshot.items_left || '—', escape)}
      ${line(copy.warningLightsLabel, snapshot.warning_lights.join(', ') || '—', escape)}
      ${exterior_notes ? line(copy.exteriorNotesLabel, exterior_notes, escape) : ''}
      ${interior_notes ? line(copy.interiorNotesLabel, interior_notes, escape) : ''}
    </div>
    ${markers ? `<h2>${copy.damageMarkersTitle}</h2>${markers}` : ''}
    ${photos ? `<h2>${copy.photosTitle}</h2><div class="check-in-photos">${photos}</div>` : ''}`;
}

function buildCommitments(
  input: WorkshopCheckInProtocolDocument,
  copy: WorkshopCheckInProtocolCopy,
  escape: EscapeHtml,
): string {
  if (!input.commitmentsRecorded) return '';
  const { facts, documentLocale } = input;
  const dateTime = dateTimeFormatter(documentLocale, facts.time_zone);
  const money = createDocumentNumberFormatter(
    formatLocaleForDisplayLanguage(documentLocale),
  );
  const loaner = facts.loaner
    ? `${[facts.loaner.name, facts.loaner.plate].filter(Boolean).join(' · ')}, ${dateTime(facts.loaner.planned_from)} – ${dateTime(facts.loaner.planned_to)}`
    : copy.noLoaner;
  return `
    <h2>${copy.commitmentsTitle}</h2>
    <div class="protocol-rows">
      ${line(copy.pickupLabel, facts.pickup_promised_at ? dateTime(facts.pickup_promised_at) : '—', escape)}
      ${line(copy.callbackLabel, facts.callback_phone || '—', escape)}
      ${line(copy.approvalLimitLabel, facts.approval_limit_cents === null ? '—' : money.formatAmount(facts.approval_limit_cents / 100), escape)}
      ${line(copy.loanerLabel, loaner, escape)}
    </div>`;
}

function buildSignature(
  input: WorkshopCheckInProtocolDocument,
  signedAt: string,
  escape: EscapeHtml,
): string {
  const copy = getWorkshopCheckInPdfCopy(input.documentLocale, 'localized');
  const { signature } = input.snapshot;
  return `
    <div style="page-break-inside: avoid;">
      <h2>${copy.signatureTitle}</h2>
      ${line(copy.signedByLabel, signature.signed_by_name, escape)}
      ${line(copy.signedAtLabel, signedAt, escape)}
      <div class="check-in-ack">${escape(signature.acknowledgement_text)}</div>
      <div style="margin-top: 12px;">
        <img class="check-in-signature" src="${input.embedded.signatureDataUrl}" alt="" />
      </div>
    </div>`;
}

/**
 * The customer copy of the Annahme (AUT-3907). Built only from the signed snapshot: no internal notes,
 * no tasks, no checklist and no internal-document badge.
 */
export function buildWorkshopCheckInProtocolHtml(
  input: WorkshopCheckInProtocolDocument,
  escape: EscapeHtml,
): string {
  const copy = getWorkshopCheckInProtocolCopy(input.documentLocale);
  const signedAt = dateTimeFormatter(
    input.documentLocale,
    input.facts.time_zone,
  )(input.snapshot.signature.signed_at);
  return `
    <!DOCTYPE html>
    <html lang="${input.documentLocale}">
    <head><style>${buildProtocolStyles()}</style></head>
    <body>
      ${buildHead(input, copy, signedAt, escape)}
      ${buildParties(input.facts, copy, escape)}
      ${buildRequest(input, copy, escape)}
      ${buildCondition(input, escape)}
      ${buildCommitments(input, copy, escape)}
      ${buildSignature(input, signedAt, escape)}
    </body>
    </html>`;
}
