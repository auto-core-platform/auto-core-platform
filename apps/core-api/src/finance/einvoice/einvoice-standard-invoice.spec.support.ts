import { DiscountType, InvoiceTaxMode, Prisma } from '@prisma/client';
import {
  buildInvoiceSnapshotV2,
  computeStandardInvoiceTotals,
  convertGrossUnitPriceToNet,
  type InvoiceSnapshotV2,
} from '../../invoices/invoice-snapshot-v2.js';
import type { EInvoiceProfile } from './einvoice-profile.registry.js';
import type {
  EInvoiceFrozenFacts,
  EInvoiceStandardInvoiceInput,
} from './einvoice-standard-invoice.js';

export type FixtureLine = {
  quantity: string;
  unit: string;
  price?: string;
  grossPrice?: string;
  rate?: string;
  discountPercent?: string;
  name?: string;
  minutesPerAw?: string | null;
};

export type FixtureOptions = {
  lines?: FixtureLine[];
  globalDiscount?: string;
  /** AUT-4064: agreed final gross price. */
  targetGross?: string;
  /** Extra properties copied onto the Prisma rows the snapshot is built from. */
  invoice?: Record<string, unknown>;
  seller?: Record<string, unknown>;
  customer?: Record<string, unknown>;
};

const decimal = (value: string) => new Prisma.Decimal(value);

/** 2 parts, 3 AW of 5 minutes and 1.5 litres at 7 % with a line discount. */
export const standardLines: FixtureLine[] = [
  { quantity: '2', unit: 'pcs', price: '50.00', name: 'Bremsscheibe' },
  { quantity: '3', unit: 'aw', price: '12.00', minutesPerAw: '5' },
  {
    quantity: '1.5',
    unit: 'l',
    price: '10.00',
    rate: '7',
    discountPercent: '10',
    name: 'Fachbuch & <Anleitung>',
  },
];

/** A committed snapshot as core builds it, with the facts an e-invoice adds. Dates are never compared with today. */
export function invoiceInput(
  profile: EInvoiceProfile,
  options: FixtureOptions = {},
): EInvoiceStandardInvoiceInput {
  const lines = (options.lines ?? standardLines).map((line, index) => {
    const taxRate = decimal(line.rate ?? '19');
    const grossUnitPrice = line.grossPrice ? decimal(line.grossPrice) : null;
    return {
      ...line,
      id: `line-${index + 1}`,
      description: line.name ?? 'Arbeitszeit',
      quantity: decimal(line.quantity),
      unitPrice: grossUnitPrice
        ? convertGrossUnitPriceToNet(grossUnitPrice, taxRate)
        : decimal(line.price ?? '0'),
      grossUnitPrice,
      taxRate,
      lineDiscountType: line.discountPercent ? DiscountType.PERCENTAGE : null,
      lineDiscountValue: line.discountPercent
        ? decimal(line.discountPercent)
        : null,
      revenueGroupName: 'Werkstatterlöse',
      accountingAllocation: {
        profileCode: 'SKR03',
        profileVersion: 1,
        sourceCategoryKey: 'key',
        sourceCategoryLabel: 'label',
        revenueAccount: '8400',
        debtorAccount: '10000',
        taxMode: 'STANDARD' as const,
        taxRate: '19.00',
        taxTreatment: 'automatic' as const,
        buKey: null,
        countryIso: 'DE' as const,
        currency: 'EUR' as const,
      },
    };
  });
  const globalType = options.globalDiscount ? DiscountType.FLAT_AMOUNT : null;
  const globalValue = options.globalDiscount
    ? decimal(options.globalDiscount)
    : null;
  const targetGross = options.targetGross ? decimal(options.targetGross) : null;
  const committed = new Date('2027-01-11T10:00:00Z');
  const snapshot: InvoiceSnapshotV2 = buildInvoiceSnapshotV2({
    invoice: {
      tax_mode: InvoiceTaxMode.STANDARD,
      date: committed,
      due_date: new Date('2027-01-25T10:00:00Z'),
      supply_date_from: new Date('2027-01-08T00:00:00Z'),
      supply_date_to: new Date('2027-01-08T00:00:00Z'),
      global_discount_type: globalType,
      global_discount_value: globalValue,
      global_discount_target_gross: targetGross,
      total_gross: computeStandardInvoiceTotals(
        lines,
        globalType,
        globalValue,
        targetGross,
      ).totalGross,
      notes: null,
      items: [],
      vehicle: null,
      customer: {
        type: 'COMPANY',
        company_name: 'Kunde GmbH',
        first_name: 'Karl',
        last_name: 'Kunde',
        vat_id: 'DE987654321',
        address_street: 'Kundenweg 2',
        address_zip: '20095',
        address_city: 'Hamburg',
        address_country: 'DE',
        payment_terms_days: 14,
        ...options.customer,
      },
      ...options.invoice,
    } as never,
    seller: {
      name: 'Werkstatt GmbH',
      country_iso: 'DE',
      address_street: 'Hauptstraße 1',
      address_zip: '10115',
      address_city: 'Berlin',
      vat_id: 'DE123456789',
      tax_number: null,
      iban: 'DE02120300000000202051',
      bic: 'BYLADEM1001',
      email: 'buchhaltung@example.invalid',
      phone: '+49 30 1234567',
      payment_terms_text: 'Zahlbar innerhalb von 14 Tagen',
      ...options.seller,
    } as never,
    siteId: 'site-1',
    legalEntityId: 'le-1',
    lineAllocations: lines,
    committedAt: committed,
    timeZone: 'Europe/Berlin',
  });
  const facts: EInvoiceFrozenFacts = {
    seller: {
      contactName: 'Erika Muster',
      electronicAddress: 'rechnung@example.invalid',
      electronicAddressScheme: 'EM',
      paymentMeansCode: '58',
    },
    buyer: {
      electronicAddress: 'ap@example.invalid',
      electronicAddressScheme: 'EM',
    },
    buyerReference: 'LEITWEG-1',
    purchaseOrderReference: 'PO-7',
    lineUnits: Object.fromEntries(
      lines.map((line) => [
        line.id,
        line.unit === 'aw'
          ? {
              unit: line.unit,
              aw: {
                minutesPerAw: line.minutesPerAw ?? null,
                scheduleId: 'schedule-1',
                scheduleRevision: 2,
              },
            }
          : { unit: line.unit },
      ]),
    ),
    grossUnitPrices: Object.fromEntries(
      lines.flatMap((line) =>
        line.grossPrice ? [[line.id, line.grossPrice]] : [],
      ),
    ),
    globalDiscount: options.globalDiscount
      ? { type: DiscountType.FLAT_AMOUNT, value: options.globalDiscount }
      : null,
    ...(options.targetGross ? { targetGross: options.targetGross } : {}),
  };
  return { profile, invoiceNumber: 'RE-2027-0001', snapshot, facts };
}
