import { DiscountType, InvoiceTaxMode, Prisma } from '@prisma/client';
import {
  buildInvoiceSnapshotV2,
  computeStandardInvoiceTotals,
  convertGrossUnitPriceToNet,
  type InvoiceSnapshotV2,
} from '../../invoices/invoice-snapshot-v2.js';
import type { InvoiceSnapshotV3 } from '../../invoices/invoice-snapshot-v3.js';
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
  /** Flat discount of the whole line. */
  discountFlat?: string;
  /** Net frozen at the handover, when it is not price times quantity less discount. */
  net?: string;
  name?: string;
  minutesPerAw?: string | null;
  /** With it the invoice is a collective one; then every line needs it. */
  delivery?: { number: string; date: string };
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

const filterDelivery = { number: 'LS-2026-0101', date: '2026-12-03' };
const discDelivery = { number: 'LS-2026-0102', date: '2026-12-10' };
const batteryDelivery = { number: 'LS-2026-0103', date: '2026-12-29' };

/** Case 3 of the collective invoice for a German seller: 314.00 / 59.66 / 373.66. */
export const caseThreeLines: FixtureLine[] = [
  {
    quantity: '4',
    unit: 'pcs',
    price: '12.50',
    name: 'Ölfilter',
    delivery: filterDelivery,
  },
  {
    quantity: '2',
    unit: 'pcs',
    price: '80.00',
    discountPercent: '10',
    name: 'Bremsscheibe',
    delivery: discDelivery,
  },
  {
    quantity: '1',
    unit: 'pcs',
    price: '120.00',
    name: 'Batterie',
    delivery: batteryDelivery,
  },
];

/** Two discs for 80.00 each less 5.00 for both, next to another delivery. */
export const flatDiscountLines: FixtureLine[] = [
  caseThreeLines[0],
  {
    quantity: '2',
    unit: 'pcs',
    price: '80.00',
    discountFlat: '5.00',
    name: 'Bremsscheibe',
    delivery: discDelivery,
  },
];

/** The most that one collective invoice bills: 250 deliveries of four lines. */
export const largestCollectiveLines = (): FixtureLine[] =>
  Array.from({ length: 1000 }, (_, index) => {
    const delivery = Math.floor(index / 4);
    const day = String(1 + Math.floor(delivery / 10)).padStart(2, '0');
    return {
      quantity: '2',
      unit: 'pcs',
      price: '12.50',
      name: `Artikel ${index + 1}`,
      delivery: {
        number: `LS-2026-${1000 + delivery}`,
        date: `2026-12-${day}`,
      },
    };
  });

function lineDiscount({ discountPercent, discountFlat }: FixtureLine) {
  if (discountFlat) {
    return {
      lineDiscountType: DiscountType.FLAT_AMOUNT,
      lineDiscountValue: decimal(discountFlat),
    };
  }
  return {
    lineDiscountType: discountPercent ? DiscountType.PERCENTAGE : null,
    lineDiscountValue: discountPercent ? decimal(discountPercent) : null,
  };
}

/** The snapshot as it is, or as a collective invoice when the lines name their deliveries. */
function withDeliveries(
  base: InvoiceSnapshotV2,
  lines: FixtureLine[],
): InvoiceSnapshotV2 | InvoiceSnapshotV3 {
  if (!lines.some((line) => line.delivery)) return base;
  const dates = new Map<string, string>();
  for (const { delivery } of lines) {
    if (delivery) dates.set(delivery.number, delivery.date);
  }
  return {
    ...base,
    schema_version: 3,
    origin: 'COLLECTIVE_COUNTER',
    billing_month: '2026-12',
    billing_time_zone: 'Europe/Berlin',
    source_fingerprint: 'a'.repeat(64),
    deliveries: [...dates].map(([number, date]) => ({
      id: `delivery-${number}`,
      number,
      date,
      sales_order_id: `order-${number}`,
      order_number: `SO-${number}`,
    })),
    items: base.items.map((item, index) => ({
      ...item,
      unit: lines[index].unit,
      delivery_id: `delivery-${lines[index].delivery?.number}`,
      delivery_line_id: `delivery-line-${index + 1}`,
    })),
  };
}

/** A committed snapshot as core builds it, with the facts an e-invoice adds. Dates are never compared with today. */
export function invoiceInput(
  profile: EInvoiceProfile,
  options: FixtureOptions = {},
): EInvoiceStandardInvoiceInput {
  const source = options.lines ?? standardLines;
  const lines = source.map((line, index) => {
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
      ...lineDiscount(line),
      ...(line.net ? { fixedNet: decimal(line.net) } : {}),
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
  const supplyDays = source
    .map((line) => line.delivery?.date ?? '2027-01-08')
    .sort();
  const base = buildInvoiceSnapshotV2({
    invoice: {
      tax_mode: InvoiceTaxMode.STANDARD,
      date: committed,
      due_date: new Date('2027-01-25T10:00:00Z'),
      supply_date_from: new Date(`${supplyDays[0]}T00:00:00Z`),
      supply_date_to: new Date(`${supplyDays.at(-1)}T00:00:00Z`),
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
  return {
    profile,
    invoiceNumber: 'RE-2027-0001',
    snapshot: withDeliveries(base, source),
    facts,
  };
}
