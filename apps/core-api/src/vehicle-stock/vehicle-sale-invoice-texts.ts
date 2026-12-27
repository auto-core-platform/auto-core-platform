import type { Prisma } from '@prisma/client';
import { createDocumentNumberFormatter } from '../common/format/document-number-format.js';
import {
  loadTenantDefaultLocale,
  resolveCustomerDocumentLanguage,
} from '../common/i18n/customer-document-language.js';
import {
  DEFAULT_FORMAT_LOCALE,
  type DisplayLanguage,
} from '../common/i18n/display-language.js';
import { createPdfTranslator } from '../common/i18n/pdf-i18n.js';
import { knownVehicleYear } from '../vehicle/vehicle-incomplete.util.js';

export type InvoicedVehicle = {
  year: number;
  make: string;
  model: string;
  vin: string | null;
  plate?: string | null;
  mileage?: number | null;
};

/**
 * A car as the sale invoice names it, in the language of the document (AUT-3584). What is unknown is left
 * out, never printed empty or as year 0 (AUT-4384).
 */
export function vehicleInvoiceDescription(
  vehicle: InvoicedVehicle,
  language: DisplayLanguage,
): string {
  const t = createPdfTranslator(language);
  const year = knownVehicleYear(vehicle.year);
  const { vin, plate, mileage } = vehicle;
  const km = createDocumentNumberFormatter(DEFAULT_FORMAT_LOCALE);
  return [
    `${vehicle.make} ${vehicle.model}`.trim(),
    year === null ? null : t('invoice.vehicleModelYear', { year }),
    vin ? t('invoice.vehicleVin', { vin }) : null,
    plate ? t('invoice.vehiclePlate', { plate }) : null,
    mileage == null ? null : `${km.formatQuantity(mileage)} km`,
  ]
    .filter(Boolean)
    .join(', ');
}

/** The language of the documents this buyer gets. */
export async function loadSaleDocumentLanguage(
  tx: Prisma.TransactionClient,
  tenantId: string,
  customer: { preferred_language: DisplayLanguage | null } | null,
): Promise<DisplayLanguage> {
  return resolveCustomerDocumentLanguage(
    customer,
    await loadTenantDefaultLocale(tx, tenantId),
  );
}
