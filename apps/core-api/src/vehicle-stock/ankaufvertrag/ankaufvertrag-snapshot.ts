import type { InvoiceSnapshotV2Branding } from '../../invoices/invoice-snapshot-v2.js';
import { hashCanonicalJson } from '../../invoices/invoice-snapshot-hash.js';
import {
  ANKAUFVERTRAG_TEXT_VERSION,
  type AnkaufvertragCountry,
} from './ankaufvertrag-text.js';

export type AnkaufvertragParty = {
  name: string;
  address_street: string | null;
  address_zip: string | null;
  address_city: string | null;
  address_country: string | null;
  vat_id: string | null;
};

/**
 * The frozen facts of one purchase contract. Only the fields listed here reach the database and the PDF:
 * no bank account number and no ID number.
 */
export type AnkaufvertragSnapshot = {
  schema_version: 1;
  text_version: string;
  country: AnkaufvertragCountry;
  purchase_number: string;
  seller: AnkaufvertragParty & { business: boolean };
  buyer: AnkaufvertragParty & { registration_number: string | null };
  vehicle: {
    make: string;
    model: string;
    year: number;
    vin: string;
    plate: string | null;
    color: string | null;
    mileage: number;
    first_registration_date: string | null;
  };
  price_eur: string;
  payment_way: 'BANK_TRANSFER' | 'CASH';
  loan: { bank: string; amount_eur: string } | null;
  known_accidents: string | null;
  known_defects: string | null;
  key_count: number;
  handed_over_documents: string | null;
  branding: Omit<InvoiceSnapshotV2Branding, 'renderer_version'>;
};

export type AnkaufvertragFacts = Omit<
  AnkaufvertragSnapshot,
  'schema_version' | 'text_version'
>;

export function buildAnkaufvertragSnapshot(
  facts: AnkaufvertragFacts,
): AnkaufvertragSnapshot {
  return {
    schema_version: 1,
    text_version: ANKAUFVERTRAG_TEXT_VERSION,
    ...facts,
  };
}

/** `branding.resolved_at` only records when the branding was read, so it never makes a new version. */
export function hashAnkaufvertragSnapshot(
  snapshot: AnkaufvertragSnapshot,
): string {
  const branding: Record<string, unknown> = { ...snapshot.branding };
  delete branding.resolved_at;
  return hashCanonicalJson({ ...snapshot, branding });
}

export function ankaufvertragArchiveKey(params: {
  tenantId: string;
  purchaseId: string;
  snapshotSha256: string;
}): string {
  return `vehicle-purchase-ankaufvertrag-archives/${params.tenantId}/${params.purchaseId}/${params.snapshotSha256}.pdf`;
}

export function ankaufvertragArchiveIdentity(params: {
  tenantId: string;
  purchaseId: string;
  snapshotSha256: string;
}): Record<string, string> {
  return {
    tenant_id: params.tenantId,
    vehicle_purchase_id: params.purchaseId,
    snapshot_sha256: params.snapshotSha256,
  };
}
