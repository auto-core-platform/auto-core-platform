import type { WorkshopLineItemType } from '@prisma/client';
import { formatViennaDateTime } from '../common/i18n/vienna-date-time.js';
import type { WarrantyClaimResponse } from './warranty-claim.mapper.js';
import { isPartlyApproved } from './warranty-claim.partial.js';

export const DEFAULT_PRIMARY = '#1d4ed8';
export const DEFAULT_SECONDARY = '#0f172a';
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export const TYPE_TITLES: Record<WarrantyClaimResponse['type'], string> = {
  GARANTIE: 'Garantieantrag',
  KULANZ: 'Kulanzantrag',
  GEWAEHRLEISTUNG: 'Gewährleistungsantrag',
};

const STATUS_LABELS: Record<WarrantyClaimResponse['status'], string> = {
  DRAFT: 'Entwurf',
  SUBMITTED_EXTERNALLY: 'Beim Hersteller eingereicht',
  APPROVED: 'Genehmigt',
  REJECTED: 'Abgelehnt',
  CLOSED: 'Abgeschlossen',
};

/** AUT-4229: a partial approval shows as such, also after the claim was closed. */
export function statusText(claim: WarrantyClaimResponse): string {
  if (!isPartlyApproved(claim)) return STATUS_LABELS[claim.status];
  return claim.status === 'CLOSED'
    ? `${STATUS_LABELS.CLOSED} · Teilweise genehmigt`
    : 'Teilweise genehmigt';
}

export const LINE_TYPE_LABELS: Record<WorkshopLineItemType, string> = {
  LABOR: 'Arbeit',
  PART: 'Teil',
  FEE: 'Nebenleistung',
};

export type WarrantyClaimPdfContent = {
  claim: WarrantyClaimResponse;
  order: {
    orderNumber: string;
    odometer: number | null;
    vehicle: {
      make: string;
      model: string;
      vin: string | null;
      plate: string | null;
    };
  };
  seller: { name: string; addressLines: string[]; vatId: string | null };
  tokens: { primaryColor: string; secondaryColor: string };
  logoDataUrl: string | null;
  generatedAt: Date;
};

export function safeColor(value: string, fallback: string): string {
  return HEX_COLOR.test(value) ? value : fallback;
}

/** `YYYY-MM-DD` to `DD.MM.YYYY`. */
export function formatDeDay(isoDay: string): string {
  const [year, month, day] = isoDay.split('-');
  return `${day}.${month}.${year}`;
}

/** Amount in EUR with German notation, for example `1.250,00 €`. */
export function formatDeEuro(amount: string): string {
  const formatted = new Intl.NumberFormat('de-DE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(amount));
  return `${formatted} €`;
}

export function formatTimestamp(iso: string | null): string {
  return iso ? formatViennaDateTime(new Date(iso)) : '–';
}

export function formatDay(isoDay: string | null): string {
  return isoDay ? formatDeDay(isoDay) : '–';
}

export function formatQuantity(value: string): string {
  return Number(value).toLocaleString('de-DE', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 3,
  });
}

export function formatOdometer(value: number | null): string {
  return value === null ? '–' : `${value.toLocaleString('de-DE')} km`;
}
