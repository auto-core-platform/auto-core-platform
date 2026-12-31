/**
 * Closed, versioned mapping of source line units to UN/ECE Recommendation 20 (BT-130, ADR-0054 §3).
 * Unknown or missing units throw: KoSIT only warns about them (BR-CL-23), and C62 is never a fallback.
 */
import { Prisma } from '@prisma/client';
import { EInvoiceMappingError } from './einvoice-mapping.error.js';

export const E_INVOICE_UNIT_MAPPING_VERSION = 'rec20-v1';

const UNIT_CODES: Readonly<Record<string, string>> = {
  pcs: 'H87',
  h: 'HUR',
  min: 'MIN',
  l: 'LTR',
  kg: 'KGM',
  c62: 'C62',
};

const unitCodeOf = (unit: string | undefined): string | undefined =>
  unit !== undefined && Object.hasOwn(UNIT_CODES, unit)
    ? UNIT_CODES[unit]
    : undefined;

/** True for a unit that is written as it is; AW also needs its minutes. */
export const hasEInvoiceUnit = (unit: string | undefined): boolean =>
  unitCodeOf(unit) !== undefined;

/** Decimals that BT-129 and BT-149 may carry without losing precision. */
const MAX_QUANTITY_DECIMALS = 4;

/** Minutes per AW of the labour schedule that priced the line. */
export type EInvoiceAwSchedule = {
  minutesPerAw: string | null;
  scheduleId: string;
  scheduleRevision: number;
};

export type EInvoiceSourceUnit = {
  unit: string;
  /** Required for the unit `aw`. */
  aw?: EInvoiceAwSchedule | null;
};

export type EInvoiceQuantity = {
  unitCode: string;
  mappingVersion: string;
  /** BT-129 */
  quantity: string;
  /** BT-149; null means a price per one unit. */
  priceBaseQuantity: string | null;
  /** The frozen AW conversion. */
  aw: (EInvoiceAwSchedule & { count: string; minutesPerAw: string }) | null;
};

function representable(value: Prisma.Decimal, lineId: string): string {
  if (value.decimalPlaces() > MAX_QUANTITY_DECIMALS) {
    throw new EInvoiceMappingError(
      'UNIT_PRECISION',
      `Line ${lineId}: quantity ${value.toFixed()} has too many decimals.`,
    );
  }
  return value.toFixed();
}

function fromAw(
  count: Prisma.Decimal,
  aw: EInvoiceAwSchedule | null | undefined,
  lineId: string,
): EInvoiceQuantity {
  const factor = aw?.minutesPerAw ? new Prisma.Decimal(aw.minutesPerAw) : null;
  if (!aw || !factor?.gt(0)) {
    throw new EInvoiceMappingError(
      'AW_FACTOR_MISSING',
      `Line ${lineId}: minutes per AW are missing.`,
    );
  }
  const minutesPerAw = representable(factor, lineId);
  return {
    unitCode: UNIT_CODES.min,
    mappingVersion: E_INVOICE_UNIT_MAPPING_VERSION,
    quantity: representable(count.mul(factor), lineId),
    // The price stays per AW, so its base is one AW in minutes and the line net does not change.
    priceBaseQuantity: minutesPerAw,
    aw: {
      count: count.toFixed(),
      minutesPerAw,
      scheduleId: aw.scheduleId,
      scheduleRevision: aw.scheduleRevision,
    },
  };
}

export function resolveEInvoiceQuantity(
  count: Prisma.Decimal,
  source: EInvoiceSourceUnit | undefined,
  lineId: string,
): EInvoiceQuantity {
  if (source?.unit === 'aw') return fromAw(count, source.aw, lineId);
  const unitCode = unitCodeOf(source?.unit);
  if (!unitCode) {
    throw new EInvoiceMappingError(
      'UNKNOWN_UNIT',
      `Line ${lineId}: unit ${source?.unit ?? '(none)'} has no UN/ECE code.`,
    );
  }
  return {
    unitCode,
    mappingVersion: E_INVOICE_UNIT_MAPPING_VERSION,
    quantity: representable(count, lineId),
    priceBaseQuantity: null,
    aw: null,
  };
}
