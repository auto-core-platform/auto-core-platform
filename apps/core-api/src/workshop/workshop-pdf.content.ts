/** Values of the job card and check-in, shared by the document builder and the legacy layout. */
import { WorkshopMediaPurpose, type DisplayLanguage } from '@prisma/client';
import type { DocumentNumberFormatter } from '../common/format/document-number-format.js';
import { knownVehicleYear } from '../vehicle/vehicle-incomplete.util.js';
import type { WorkshopCheckInEvidenceSnapshot } from './workshop-check-in-evidence-snapshot.js';
import type { getWorkshopCheckInPdfCopy } from './workshop-pdf-check-in-copy.js';
import type { WorkshopOrderForPdf } from './workshop-pdf.types.js';

export function workshopCustomerName(
  customer: WorkshopOrderForPdf['customer'],
): string {
  const personName = [customer?.first_name, customer?.last_name]
    .filter(Boolean)
    .join(' ')
    .trim();
  const name =
    customer?.type === 'COMPANY'
      ? (customer.company_name ?? personName)
      : personName;
  return name.trim() || '—';
}

export function workshopCustomerCityLine(
  customer: WorkshopOrderForPdf['customer'],
): string {
  return [customer?.address_zip, customer?.address_city]
    .filter(Boolean)
    .join(' ');
}

export function workshopVehicleHeading(
  vehicle: WorkshopOrderForPdf['vehicle'],
): string {
  return `${vehicle?.make || '—'} ${vehicle?.model || '—'} (${knownVehicleYear(vehicle?.year) || '—'})`;
}

export function workshopOdometerText(
  odometer: number | null | undefined,
): string {
  return odometer != null
    ? `${new Intl.NumberFormat('de-AT').format(odometer)} km`
    : '—';
}

export function workshopFuelText(fuelLevel: number | null | undefined): string {
  return fuelLevel != null ? `${fuelLevel}%` : '—';
}

type LineQuantity =
  WorkshopOrderForPdf['tasks'][number]['line_items'][number]['quantity'];

/** `"2"` as stored by older clients reads as `2`. */
const stripQuotes = (value: string): string =>
  /^".*"$/s.test(value) ? value.slice(1, -1).trim() : value;

function normalizeLineQuantity(
  quantity: LineQuantity | null | undefined,
): string | number | null {
  if (quantity === null || quantity === undefined) {
    return null;
  }
  if (typeof quantity === 'number') {
    return Number.isFinite(quantity) ? quantity : null;
  }
  return stripQuotes(String(quantity).trim()) || null;
}

export function workshopLineQuantityText(
  quantity: LineQuantity | null | undefined,
  numbers: DocumentNumberFormatter,
): string {
  const normalized = normalizeLineQuantity(quantity);
  return normalized === null ? '—' : numbers.formatQuantity(normalized);
}

export function formatCheckInTimestamp(
  iso: string,
  documentLocale: DisplayLanguage,
): string {
  return new Intl.DateTimeFormat(documentLocale === 'de' ? 'de-AT' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(new Date(iso));
}

export function checklistStatusLabel(
  passed: boolean | null,
  copy: ReturnType<typeof getWorkshopCheckInPdfCopy>,
): string {
  if (passed === true) {
    return copy.checklistPassedLabel;
  }
  if (passed === false) {
    return copy.checklistFailedLabel;
  }
  return copy.checklistOpenLabel;
}

/** Check-in photos that no damage marker shows. */
export function unattachedCheckInPhotoIds(
  snapshot: WorkshopCheckInEvidenceSnapshot,
): string[] {
  const attached = new Set(
    snapshot.damage_markers.flatMap((marker) => marker.media_ids),
  );
  return snapshot.media
    .filter(
      (item) =>
        item.purpose === WorkshopMediaPurpose.CHECK_IN &&
        !attached.has(item.id),
    )
    .map((item) => item.id);
}
