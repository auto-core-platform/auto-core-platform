import { UnprocessableEntityException } from '@nestjs/common';
import {
  CustomerType,
  InvoiceLineKind,
  InvoiceTaxCase,
  InvoiceTaxMode,
  Prisma,
} from '@prisma/client';
import { euVatIdCountry, isEuCountry, normalizeVatId } from './eu-vat-id.js';

export const TAX_CASES: readonly InvoiceTaxCase[] = [
  InvoiceTaxCase.DOMESTIC,
  InvoiceTaxCase.IC_SUPPLY,
  InvoiceTaxCase.REVERSE_CHARGE,
  InvoiceTaxCase.EXPORT,
  InvoiceTaxCase.THIRD_COUNTRY_SERVICE,
];

/** What the document bills: an order with labour is one service; workshop parts without labour are a supply. */
export type TaxCaseDocumentKind =
  'SALES' | 'SERVICE' | 'WORKSHOP_PARTS' | 'VEHICLE_SALE';

export type TaxCaseMissingCondition =
  | 'margin_scheme'
  | 'document_kind'
  | 'customer_not_company'
  | 'customer_uid'
  | 'customer_uid_not_other_eu'
  | 'seller_uid'
  | 'customer_country_not_other_eu'
  | 'customer_country_not_third'
  | 'new_vehicle'
  | 'vies_invalid';

export type TaxCaseContext = {
  kind: TaxCaseDocumentKind;
  taxMode: InvoiceTaxMode;
  seller: { country_iso: 'AT' | 'DE'; vat_id: string | null };
  customer: {
    type: CustomerType;
    vat_id: string | null;
    address_country: string | null;
  };
  vehicle?: {
    first_registration_date: Date | null;
    mileage: number | null;
  } | null;
  /** The day the vehicle's age is measured from. */
  on: Date;
};

/** Typed in by hand; the online VIES lookup is AUT-367. */
export type TaxCaseEvidence = {
  viesResult?: 'VALID' | 'INVALID' | null;
  viesCheckedOn?: string | null;
  viesMissingConfirmed?: boolean;
  proofPresent?: boolean;
  /** The customer UID the check and the confirmation were entered for. */
  viesVatId?: string | null;
};

/** A VIES check belongs to one UID: after the customer's UID changed it no longer counts. */
export function parseTaxCaseEvidence(
  value: unknown,
  customerVatId: string | null,
): TaxCaseEvidence {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const evidence: TaxCaseEvidence = value;
  return (evidence.viesVatId ?? '') === normalizeVatId(customerVatId)
    ? evidence
    : { proofPresent: evidence.proofPresent };
}

/** Art. 1 (9) UStG Binnenmarkt: at most 6 months old or at most 6000 km. */
export function isNewVehicle(
  vehicle: NonNullable<TaxCaseContext['vehicle']>,
  on: Date,
): boolean {
  if (!vehicle.first_registration_date) return true;
  if (vehicle.mileage !== null && vehicle.mileage <= 6000) return true;
  const sixMonthsAfter = new Date(vehicle.first_registration_date);
  sixMonthsAfter.setUTCMonth(sixMonthsAfter.getUTCMonth() + 6);
  return on <= sixMonthsAfter;
}

const SUPPLY_CASES: readonly InvoiceTaxCase[] = [
  InvoiceTaxCase.IC_SUPPLY,
  InvoiceTaxCase.EXPORT,
];
const SERVICE_CASES: readonly InvoiceTaxCase[] = [
  InvoiceTaxCase.REVERSE_CHARGE,
  InvoiceTaxCase.THIRD_COUNTRY_SERVICE,
];

function isOfferedFor(
  taxCase: InvoiceTaxCase,
  kind: TaxCaseDocumentKind,
): boolean {
  if (kind === 'SERVICE') return SERVICE_CASES.includes(taxCase);
  if (kind === 'SALES') return true;
  return SUPPLY_CASES.includes(taxCase);
}

function euUidConditions(context: TaxCaseContext): TaxCaseMissingCondition[] {
  const missing: TaxCaseMissingCondition[] = [];
  if (context.customer.type !== CustomerType.COMPANY) {
    missing.push('customer_not_company');
  }
  const uidCountry = euVatIdCountry(context.customer.vat_id);
  if (!uidCountry) {
    missing.push('customer_uid');
  } else if (uidCountry === context.seller.country_iso) {
    missing.push('customer_uid_not_other_eu');
  }
  if (euVatIdCountry(context.seller.vat_id) !== context.seller.country_iso) {
    missing.push('seller_uid');
  }
  return missing;
}

function customerCountry(context: TaxCaseContext): string {
  return (context.customer.address_country ?? '').trim().toUpperCase();
}

function isThirdCountry(country: string): boolean {
  return country.length === 2 && !isEuCountry(country);
}

const CONDITIONS: Record<
  Exclude<InvoiceTaxCase, 'DOMESTIC'>,
  (context: TaxCaseContext) => TaxCaseMissingCondition[]
> = {
  IC_SUPPLY: (context) => {
    const missing = euUidConditions(context);
    const country = customerCountry(context);
    if (!isEuCountry(country) || country === context.seller.country_iso) {
      missing.push('customer_country_not_other_eu');
    }
    if (context.vehicle && isNewVehicle(context.vehicle, context.on)) {
      missing.push('new_vehicle');
    }
    return missing;
  },
  REVERSE_CHARGE: euUidConditions,
  // No tourist export: only a company gets parts tax-free; a private buyer's vehicle may leave the EU.
  EXPORT: (context) => [
    ...(isThirdCountry(customerCountry(context))
      ? []
      : ['customer_country_not_third' as const]),
    ...(context.kind !== 'VEHICLE_SALE' &&
    context.customer.type !== CustomerType.COMPANY
      ? ['customer_not_company' as const]
      : []),
  ],
  THIRD_COUNTRY_SERVICE: (context) => [
    ...(context.customer.type === CustomerType.COMPANY
      ? []
      : ['customer_not_company' as const]),
    ...(isThirdCountry(customerCountry(context))
      ? []
      : ['customer_country_not_third' as const]),
  ],
};

export function missingTaxCaseConditions(
  taxCase: InvoiceTaxCase,
  context: TaxCaseContext,
  evidence: TaxCaseEvidence = {},
): TaxCaseMissingCondition[] {
  if (taxCase === InvoiceTaxCase.DOMESTIC) return [];
  if (context.taxMode === InvoiceTaxMode.MARGIN_SCHEME) {
    return ['margin_scheme'];
  }
  if (!isOfferedFor(taxCase, context.kind)) return ['document_kind'];
  const missing = CONDITIONS[taxCase](context);
  if (needsViesCheck(taxCase) && evidence.viesResult === 'INVALID') {
    missing.push('vies_invalid');
  }
  return missing;
}

/** The case ACP proposes from country and VAT ID; a person confirms it. */
export function suggestTaxCase(context: TaxCaseContext): InvoiceTaxCase {
  const fitting = TAX_CASES.filter(
    (taxCase) =>
      taxCase !== InvoiceTaxCase.DOMESTIC &&
      missingTaxCaseConditions(taxCase, context).length === 0,
  );
  return fitting[0] ?? InvoiceTaxCase.DOMESTIC;
}

export function isTaxFreeCase(
  taxCase: InvoiceTaxCase | null | undefined,
): boolean {
  return Boolean(taxCase) && taxCase !== InvoiceTaxCase.DOMESTIC;
}

/** The note the invoice of a tax-free case states; undefined for a domestic one. */
export function taxFreeNote(
  country: 'AT' | 'DE',
  taxCase: InvoiceTaxCase | null | undefined,
): string | undefined {
  if (!taxCase || taxCase === InvoiceTaxCase.DOMESTIC) return undefined;
  return LEGAL_TEXTS[country][taxCase];
}

export function needsViesCheck(taxCase: InvoiceTaxCase): boolean {
  return (
    taxCase === InvoiceTaxCase.IC_SUPPLY ||
    taxCase === InvoiceTaxCase.REVERSE_CHARGE
  );
}

export function needsProof(taxCase: InvoiceTaxCase): boolean {
  return (
    taxCase === InvoiceTaxCase.IC_SUPPLY ||
    taxCase === InvoiceTaxCase.EXPORT ||
    taxCase === InvoiceTaxCase.THIRD_COUNTRY_SERVICE
  );
}

/** Mandatory wording per seller country (§ 11 Abs. 1a UStG, § 14a dUStG); German like the legal original. */
const LEGAL_TEXTS: Record<
  'AT' | 'DE',
  Record<Exclude<InvoiceTaxCase, 'DOMESTIC'>, string>
> = {
  AT: {
    IC_SUPPLY: 'Steuerfreie innergemeinschaftliche Lieferung',
    REVERSE_CHARGE:
      'Übergang der Steuerschuld auf den Leistungsempfänger (Reverse Charge)',
    EXPORT: 'Steuerfreie Ausfuhrlieferung',
    THIRD_COUNTRY_SERVICE:
      'Nicht steuerbare Leistung, Leistungsort beim Empfänger',
  },
  DE: {
    IC_SUPPLY: 'Steuerfreie innergemeinschaftliche Lieferung',
    REVERSE_CHARGE: 'Steuerschuldnerschaft des Leistungsempfängers',
    EXPORT: 'Steuerfreie Ausfuhrlieferung',
    THIRD_COUNTRY_SERVICE:
      'Nicht steuerbare Leistung, Leistungsort beim Empfänger',
  },
};

export type SnapshotTaxCase = {
  code: Exclude<InvoiceTaxCase, 'DOMESTIC'>;
  legal_text: string;
  seller_vat_id: string | null;
  customer_vat_id: string | null;
  vies_result: 'VALID' | 'INVALID' | null;
  vies_checked_on: string | null;
  vies_missing_confirmed: boolean;
  proof_present: boolean;
};

export function assertTaxCaseAllowed(
  taxCase: InvoiceTaxCase,
  context: TaxCaseContext,
  evidence: TaxCaseEvidence,
): void {
  const missing = missingTaxCaseConditions(taxCase, context, evidence);
  if (missing.length === 0) return;
  throw new UnprocessableEntityException({
    code: 'INVOICE_TAX_CASE_NOT_ALLOWED',
    message:
      'The conditions of this tax case are not met. Choose the domestic tax case or complete the data.',
    missingFields: missing,
  });
}

/** What the snapshot freezes; undefined for a domestic invoice, whose snapshot stays as before. */
export function buildSnapshotTaxCase(
  taxCase: InvoiceTaxCase,
  context: TaxCaseContext,
  evidence: TaxCaseEvidence,
): SnapshotTaxCase | undefined {
  if (!taxCase || taxCase === InvoiceTaxCase.DOMESTIC) return undefined;
  assertTaxCaseAllowed(taxCase, context, evidence);
  return {
    code: taxCase,
    legal_text: LEGAL_TEXTS[context.seller.country_iso][taxCase],
    seller_vat_id: normalizeVatId(context.seller.vat_id) || null,
    customer_vat_id: normalizeVatId(context.customer.vat_id) || null,
    vies_result: evidence.viesResult ?? null,
    vies_checked_on: evidence.viesCheckedOn ?? null,
    vies_missing_confirmed: evidence.viesMissingConfirmed === true,
    proof_present: evidence.proofPresent === true,
  };
}

/**
 * A down payment is invoiced with domestic VAT. Deducting it from a tax-free invoice would leave that VAT
 * charged and take only the net off, so the combination is refused.
 */
export function assertNoDownPaymentOnTaxCase(
  taxCase: SnapshotTaxCase | undefined,
  deductedDownPayments: readonly unknown[] | undefined,
): void {
  if (!taxCase || !deductedDownPayments?.length) return;
  throw new UnprocessableEntityException({
    code: 'INVOICE_TAX_CASE_NOT_ALLOWED',
    message:
      'A down payment with domestic VAT is deducted here. Cancel it first or choose the domestic tax case.',
    missingFields: ['down_payment'],
  });
}

export function assertViesDateNotFuture(
  checkedOn: string | null | undefined,
  today: string,
): void {
  if (!checkedOn || checkedOn <= today) return;
  throw new UnprocessableEntityException({
    code: 'INVOICE_TAX_CASE_NOT_ALLOWED',
    message: 'The date of the VIES check cannot be in the future.',
    missingFields: ['vies_date_future'],
  });
}

/** Issuing an EU case without a VIES result and date needs the user's confirmation. */
export function assertViesConfirmed(taxCase: SnapshotTaxCase): void {
  if (
    needsViesCheck(taxCase.code) &&
    !(taxCase.vies_result && taxCase.vies_checked_on) &&
    !taxCase.vies_missing_confirmed
  ) {
    throw new UnprocessableEntityException({
      code: 'INVOICE_TAX_CASE_VIES_UNCONFIRMED',
      message:
        'Record the VIES check or confirm that the invoice is issued without it.',
    });
  }
}

type TaxFreeLine = {
  line_kind?: InvoiceLineKind | null;
  tax_rate: Prisma.Decimal;
  tax_reason: string | null;
  gross_unit_price: Prisma.Decimal | null;
  line_discount_gross: Prisma.Decimal | null;
};

/**
 * Lines of a tax-free case are billed at 0 %. Gross prices are dropped: they include the domestic VAT and the
 * rounding rule would otherwise add it back. AUT-644: the Altteil VAT line states German VAT on the old part, so
 * it is left out; the draft keeps it, and a switch back to domestic bills it again.
 */
export function withTaxCaseRates<T extends { items: TaxFreeLine[] }>(
  invoice: T,
  taxCase: InvoiceTaxCase | null | undefined,
): T {
  if (!taxCase || taxCase === InvoiceTaxCase.DOMESTIC) return invoice;
  return {
    ...invoice,
    items: invoice.items
      .filter((item) => item.line_kind !== InvoiceLineKind.ALTTEIL_VAT)
      .map((item) => ({
        ...item,
        tax_rate: new Prisma.Decimal(0),
        tax_reason: null,
        gross_unit_price: null,
        line_discount_gross: null,
      })),
  };
}
