import type {
  CustomerType,
  TyreConstruction,
  TyreMeasurementSource,
  TyreSeason,
  TyreVehicleWeightClass,
  TyreWeightClassSource,
  TyreWheelPosition,
  TyreWinterMarking,
} from '@prisma/client';
import { hashCanonicalJson } from '../invoices/invoice-snapshot-hash.js';
import type {
  InvoiceCustomerSnapshot,
  InvoiceSellerSnapshot,
} from '../invoices/invoice-snapshot-v2.helpers.js';
import {
  buildCustomerSnapshot,
  buildSellerSnapshot,
} from '../invoices/invoice-snapshot-v2.helpers.js';
import type {
  InvoiceSnapshotV2Branding,
  InvoiceSnapshotV2TaxBucket,
} from '../invoices/invoice-snapshot-v2.js';
import {
  WORKSHOP_ESTIMATE_BRANDED_TEMPLATE_VERSION,
  WORKSHOP_ESTIMATE_TITLE,
  WORKSHOP_ESTIMATE_SNAPSHOT_SCHEMA_VERSION,
  WORKSHOP_ESTIMATE_VALIDITY_DAYS,
} from './workshop-estimate.constants.js';
import {
  buildWorkshopEstimateLegalBlock,
  buildWorkshopEstimateLegalBlockEn,
  type WorkshopEstimateLegalBlock,
} from './workshop-estimate-legal-text.js';
import type { WorkshopEstimateLine } from './workshop-estimate-lines.helpers.js';
import type { EstimateSnapshotSelection } from './workshop-estimate-selection.js';
import { hidesLineDiscount } from './workshop-estimate-lines.helpers.js';
import type { DocumentSnapshotLocaleFields } from '../common/i18n/document-snapshot-locale.js';
import { buildDocumentSnapshotLocaleFields } from '../common/i18n/document-snapshot-locale.js';
import {
  DEFAULT_DISPLAY_LANGUAGE,
  type DisplayLanguage,
} from '../common/i18n/display-language.js';
import { createPdfTranslator } from '../common/i18n/pdf-i18n.js';
import type { TyreEvaluation } from '../tyre-measurement/tyre-evaluation.js';

export type WorkshopEstimateTyrePhotoSnapshot = {
  storage_bucket: string;
  storage_key: string;
  mime_type: string;
};

export type WorkshopEstimateTyreWheelSnapshot = {
  position: TyreWheelPosition;
  tread_inner_mm: number | null;
  tread_middle_mm: number;
  tread_outer_mm: number | null;
  brand: string | null;
  model: string | null;
  size: string | null;
  dot: string | null;
  season: TyreSeason;
  construction: TyreConstruction;
  winter_marking: TyreWinterMarking;
  evaluation: TyreEvaluation;
  photo: WorkshopEstimateTyrePhotoSnapshot | null;
};

export type WorkshopEstimateTyreReportSnapshot = {
  measured_at: string;
  country: string;
  weight_class: TyreVehicleWeightClass;
  weight_class_source: TyreWeightClassSource;
  source: TyreMeasurementSource;
  worst_status: TyreEvaluation['status'];
  wheels: WorkshopEstimateTyreWheelSnapshot[];
};

/**
 * Immutable record of what the customer was offered (ADR-0025 §4). Built once
 * at send and stored with its SHA-256. Later order edits never change it.
 */
export type WorkshopEstimateSnapshot = {
  schema_version: number;
  document: {
    kind: 'WORKSHOP_ESTIMATE';
    title: string;
    estimate_number: string;
    version: number;
    issued_at: string;
    valid_from: string;
    valid_until: string;
    validity_days: number;
    non_binding: true;
    free_of_charge: boolean;
    price_display: 'GROSS' | 'NET_WITH_VAT';
  };
  seller: InvoiceSellerSnapshot;
  customer: InvoiceCustomerSnapshot;
  vehicle: {
    make: string;
    model: string;
    vin: string | null;
    plate: string | null;
    year: number | null;
  };
  order: {
    order_number: string;
    odometer: number | null;
    /** AUT-4906: set only when the name is printed, so older hashes stay valid. */
    service_advisor?: string;
  };
  lines: WorkshopEstimateLine[];
  /** AUT-3886: absent on versions sent before partial approval. */
  selection?: EstimateSnapshotSelection;
  /** AUT-4354: set when the deciding customer does not want part discounts printed. */
  hide_parts_discount?: true;
  totals: {
    total_net: string;
    total_tax: string;
    total_gross: string;
    /** AUT-2528: the invoice's gross-price rounding (net + VAT + this = total); absent when zero. */
    rounding_amount?: string;
    /** AUT-2528: priced with the shared document calculation; older versions never have it. */
    document_amounts?: true;
    tax_breakdown: InvoiceSnapshotV2TaxBucket[];
  };
  branding: WorkshopEstimateBranding;
  legal: WorkshopEstimateLegalBlock;
  /** AUT-3884: English translation of `legal`. Versions sent before it have none. */
  legal_en?: WorkshopEstimateLegalBlock;
  tyre_report?: WorkshopEstimateTyreReportSnapshot | null;
} & Partial<DocumentSnapshotLocaleFields>;

/** Frozen ADR-0024 branding, labelled with the estimate renderer version. */
export type WorkshopEstimateBranding = Omit<
  InvoiceSnapshotV2Branding,
  'renderer_version'
> & {
  renderer_version: typeof WORKSHOP_ESTIMATE_BRANDED_TEMPLATE_VERSION;
};

export function toWorkshopEstimateBranding(
  branding: InvoiceSnapshotV2Branding,
): WorkshopEstimateBranding {
  return {
    ...branding,
    renderer_version: WORKSHOP_ESTIMATE_BRANDED_TEMPLATE_VERSION,
  };
}

export type BuildWorkshopEstimateSnapshotInput = {
  estimateNumber: string;
  version: number;
  issuedAt: Date;
  validFrom: Date;
  validUntil: Date;
  freeOfCharge: boolean;
  seller: Parameters<typeof buildSellerSnapshot>[0];
  customer: Parameters<typeof buildCustomerSnapshot>[0] & {
    type: CustomerType;
  };
  vehicle: WorkshopEstimateSnapshot['vehicle'];
  order: WorkshopEstimateSnapshot['order'];
  lines: WorkshopEstimateLine[];
  selection?: EstimateSnapshotSelection;
  totals: WorkshopEstimateSnapshot['totals'];
  hidePartsDiscount?: boolean;
  branding: InvoiceSnapshotV2Branding;
  documentLocale?: DisplayLanguage;
  legalTextVersion?: string | null;
  tyreReport?: WorkshopEstimateTyreReportSnapshot | null;
};

/** Business-time date: "24.10.2026", in English with the month written out ("24 October 2026"). */
export function formatWorkshopEstimateDate(
  instant: Date,
  locale: DisplayLanguage = 'de',
): string {
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'de-AT', {
    timeZone: 'Europe/Vienna',
    day: locale === 'en' ? 'numeric' : '2-digit',
    month: locale === 'en' ? 'long' : '2-digit',
    year: 'numeric',
  }).format(instant);
}

/**
 * The exact expiry instant as printed ("24.10.2026, 10:00"; English "24 October 2026, 10:00 (Vienna
 * time)"). The stored valid_until is the send minute plus 14 x 24 hours, so the printed cut-off must
 * carry the time too; a date alone would promise the whole day.
 */
export function formatWorkshopEstimateValidUntil(
  instant: Date,
  locale: DisplayLanguage = 'de',
): string {
  const time = new Intl.DateTimeFormat('de-AT', {
    timeZone: 'Europe/Vienna',
    hour: '2-digit',
    minute: '2-digit',
  }).format(instant);
  const label = `${formatWorkshopEstimateDate(instant, locale)}, ${time}`;
  return locale === 'en' ? `${label} (Vienna time)` : label;
}

/**
 * Validity starts at the send minute and ends exactly 14 x 24 hours later. Both
 * instants are floored to whole minutes, so the stored expiry is the same instant
 * the customer sees printed, with no seconds left over.
 */
export function buildWorkshopEstimateValidityWindow(issuedAt: Date): {
  validFrom: Date;
  validUntil: Date;
} {
  const validFrom = new Date(issuedAt.getTime());
  validFrom.setUTCSeconds(0, 0);
  const validUntil = new Date(
    validFrom.getTime() + WORKSHOP_ESTIMATE_VALIDITY_DAYS * 24 * 60 * 60 * 1000,
  );
  return { validFrom, validUntil };
}

export function buildWorkshopEstimateSnapshot(
  input: BuildWorkshopEstimateSnapshotInput,
): WorkshopEstimateSnapshot {
  const documentLocale = input.documentLocale ?? DEFAULT_DISPLAY_LANGUAGE;
  const title =
    documentLocale === 'en'
      ? createPdfTranslator('en')('estimate.title')
      : WORKSHOP_ESTIMATE_TITLE;
  return {
    ...buildDocumentSnapshotLocaleFields(
      documentLocale,
      input.legalTextVersion,
    ),
    schema_version: WORKSHOP_ESTIMATE_SNAPSHOT_SCHEMA_VERSION,
    document: {
      kind: 'WORKSHOP_ESTIMATE',
      title,
      estimate_number: input.estimateNumber,
      version: input.version,
      issued_at: input.issuedAt.toISOString(),
      valid_from: input.validFrom.toISOString(),
      valid_until: input.validUntil.toISOString(),
      validity_days: WORKSHOP_ESTIMATE_VALIDITY_DAYS,
      non_binding: true,
      free_of_charge: input.freeOfCharge,
      price_display:
        input.customer.type === 'PRIVATE' ? 'GROSS' : 'NET_WITH_VAT',
    },
    seller: buildSellerSnapshot(input.seller),
    customer: buildCustomerSnapshot(input.customer),
    vehicle: input.vehicle,
    order: input.order,
    lines: input.lines,
    ...(input.selection ? { selection: input.selection } : {}),
    ...(input.hidePartsDiscount &&
    input.lines.some((line) => hidesLineDiscount(line, true))
      ? { hide_parts_discount: true as const }
      : {}),
    totals: { ...input.totals, document_amounts: true },
    branding: toWorkshopEstimateBranding(input.branding),
    legal: buildWorkshopEstimateLegalBlock({
      freeOfCharge: input.freeOfCharge,
      validUntilLabel: formatWorkshopEstimateValidUntil(input.validUntil),
    }),
    legal_en: buildWorkshopEstimateLegalBlockEn({
      freeOfCharge: input.freeOfCharge,
      validUntilLabel: formatWorkshopEstimateValidUntil(input.validUntil, 'en'),
    }),
    ...(input.tyreReport !== undefined
      ? { tyre_report: input.tyreReport }
      : {}),
  };
}

/** SHA-256 over the canonical JSON of the whole stored snapshot. */
export function hashWorkshopEstimateSnapshot(
  snapshot: WorkshopEstimateSnapshot,
): string {
  return hashCanonicalJson(snapshot);
}
