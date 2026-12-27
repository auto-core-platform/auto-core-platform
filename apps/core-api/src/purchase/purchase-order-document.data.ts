import { Prisma } from '@prisma/client';
import type { DisplayLanguage } from '../common/i18n/display-language.js';
import { germanUnitLabel } from '../common/i18n/inventory-unit-i18n.js';
import { lineNetAmount } from '../common/utils/unit-price.js';
import type {
  SupplierChanges,
  SupplierLineMark,
} from './purchase-order-supplier-change.js';

export interface PurchaseOrderDocumentData {
  orderNumber: string;
  createdAt: Date;
  buyer: {
    name: string;
    street: string | null;
    zipCity: string | null;
    email: string | null;
    phone: string | null;
  };
  vendor: {
    name: string;
    email: string | null;
    customerNumber: string | null;
    street: string | null;
    zipCity: string | null;
    country: string | null;
    vatId: string | null;
  };
  /** The ordering site; never falls back to the company address (AUT-3299). */
  delivery: {
    name: string;
    street: string | null;
    zipCity: string | null;
  };
  supplierNote: string | null;
  /** The signed-in person; null for callers without a user record. */
  contact: { name: string | null; email: string } | null;
  lines: {
    position: number;
    vendorArticleNo: string | null;
    sku: string;
    name: string;
    quantity: string;
    unit: string;
    unitCost: string;
    lineTotal: string;
    /** AUT-3294: printed behind the description of a changed, removed or cancelled line. */
    mark?: PurchaseOrderLineMark;
  }[];
  /** AUT-3294: the document reports a change or cancellation of an order the supplier already has. */
  notice?: 'change' | 'cancellation';
  total: string;
  /** Calendar date (`@db.Date`); null prints the "as agreed" wording. */
  deliveryDate: Date | null;
}

export type PurchaseOrderLineMark =
  | { kind: 'new' }
  | { kind: 'removed' }
  | { kind: 'cancelled'; open: string }
  | { kind: 'changed'; quantityFrom?: string; unitCostFrom?: string };

export interface PurchaseOrderNotice {
  kind: 'change' | 'cancellation';
  changes?: SupplierChanges;
  removedItems?: { sku: string; name: string; unit: string; id: string }[];
}

export const PURCHASE_ORDER_LABELS = {
  de: {
    title: 'Bestellung',
    date: 'Datum',
    vendor: 'Lieferant',
    account: 'Unsere Kundennummer',
    vatId: 'UID',
    pos: 'Pos.',
    article: 'Artikel-Nr. Lieferant',
    sku: 'Unsere Nr.',
    description: 'Bezeichnung',
    qty: 'Menge',
    unitPrice: 'EK-Preis',
    total: 'Summe',
    sum: 'Gesamtsumme netto',
    delivery: 'Liefertermin',
    deliveryAsAgreed: 'nach Vereinbarung',
    billTo: 'Rechnung an',
    shipTo: 'Lieferung an',
    note: 'Bemerkung',
    contact: 'Ansprechpartner',
    address: 'Lieferadresse',
    changeTitle: 'Änderung zu Bestellung',
    cancellationTitle: 'Storno zu Bestellung',
    markNew: 'NEU',
    markRemoved: 'ENTFÄLLT',
    markCancelled: 'STORNIERT',
    markChanged: 'GEÄNDERT',
    previousQuantity: 'Menge bisher',
    previousPrice: 'EK bisher',
  },
  en: {
    title: 'Purchase order',
    date: 'Date',
    vendor: 'Vendor',
    account: 'Our customer no.',
    vatId: 'VAT ID',
    pos: 'No.',
    article: 'Vendor article no.',
    sku: 'Our no.',
    description: 'Description',
    qty: 'Qty',
    unitPrice: 'Unit cost',
    total: 'Total',
    sum: 'Total net',
    delivery: 'Delivery date',
    deliveryAsAgreed: 'as agreed',
    billTo: 'Invoice to',
    shipTo: 'Deliver to',
    note: 'Remark',
    contact: 'Contact',
    address: 'Delivery address',
    changeTitle: 'Change to purchase order',
    cancellationTitle: 'Cancellation of purchase order',
    markNew: 'NEW',
    markRemoved: 'REMOVED',
    markCancelled: 'CANCELLED',
    markChanged: 'CHANGED',
    previousQuantity: 'previous qty',
    previousPrice: 'previous unit cost',
  },
} as const;

export function purchaseOrderTitle(
  data: Pick<PurchaseOrderDocumentData, 'notice'>,
  language: DisplayLanguage,
): string {
  const t = PURCHASE_ORDER_LABELS[language];
  if (data.notice === 'change') return t.changeTitle;
  return data.notice === 'cancellation' ? t.cancellationTitle : t.title;
}

export function formatPurchaseOrderLineMark(
  mark: PurchaseOrderLineMark,
  language: DisplayLanguage,
): string {
  const t = PURCHASE_ORDER_LABELS[language];
  if (mark.kind === 'new') return t.markNew;
  if (mark.kind === 'removed') return t.markRemoved;
  if (mark.kind === 'cancelled') return `${t.markCancelled}: ${mark.open}`;
  const previous = [
    mark.quantityFrom && `${t.previousQuantity} ${mark.quantityFrom}`,
    mark.unitCostFrom && `${t.previousPrice} ${mark.unitCostFrom}`,
  ].filter(Boolean);
  return `${t.markChanged} (${previous.join(', ')})`;
}

export function formatPurchaseOrderDate(
  date: Date,
  language: DisplayLanguage,
  timeZone = 'Europe/Vienna',
): string {
  return new Intl.DateTimeFormat(language === 'de' ? 'de-AT' : 'en-GB', {
    timeZone,
  }).format(date);
}

export function formatPurchaseOrderContact(
  contact: NonNullable<PurchaseOrderDocumentData['contact']>,
): string {
  return [contact.name, contact.email].filter(Boolean).join(', ');
}

/** Delivery address, remark and contact as their own e-mail paragraph. */
function emailDetails(
  data: PurchaseOrderDocumentData,
  language: DisplayLanguage,
): string[] {
  const t = PURCHASE_ORDER_LABELS[language];
  const { delivery, supplierNote, contact } = data;
  const address = [delivery.name, delivery.street, delivery.zipCity]
    .filter(Boolean)
    .join(', ');
  return [
    `${t.address}: ${address}`,
    ...(supplierNote ? [`${t.note}: ${supplierNote}`] : []),
    ...(contact
      ? [`${t.contact}: ${formatPurchaseOrderContact(contact)}`]
      : []),
    '',
  ];
}

export function buildPurchaseOrderEmail(
  data: PurchaseOrderDocumentData,
  language: DisplayLanguage,
): { subject: string; text: string } {
  if (data.notice) return buildNoticeEmail(data, language);
  if (language === 'en') {
    return {
      subject: `Purchase order ${data.orderNumber} from ${data.buyer.name}`,
      text: [
        `Dear ${data.vendor.name},`,
        '',
        `please find our purchase order ${data.orderNumber} attached as PDF.`,
        '',
        ...emailDetails(data, language),
        `Kind regards`,
        data.buyer.name,
      ].join('\n'),
    };
  }
  return {
    subject: `Bestellung ${data.orderNumber} von ${data.buyer.name}`,
    text: [
      `Guten Tag ${data.vendor.name},`,
      '',
      `anbei erhalten Sie unsere Bestellung ${data.orderNumber} als PDF.`,
      '',
      ...emailDetails(data, language),
      'Freundliche Grüße',
      data.buyer.name,
    ].join('\n'),
  };
}

function buildNoticeEmail(
  data: PurchaseOrderDocumentData,
  language: DisplayLanguage,
): { subject: string; text: string } {
  const heading = `${purchaseOrderTitle(data, language)} ${data.orderNumber}`;
  const change = data.notice === 'change';
  const [greeting, body, closing, from] =
    language === 'en'
      ? [
          'Dear',
          change
            ? `our purchase order ${data.orderNumber} has changed. The attached PDF marks the changed lines.`
            : `we cancel the open quantity of our purchase order ${data.orderNumber}. Details are in the attached PDF.`,
          'Kind regards',
          'from',
        ]
      : [
          'Guten Tag',
          change
            ? `unsere Bestellung ${data.orderNumber} hat sich geändert. Die geänderten Zeilen sind im PDF markiert.`
            : `wir stornieren die offene Menge unserer Bestellung ${data.orderNumber}. Details finden Sie im PDF.`,
          'Freundliche Grüße',
          'von',
        ];
  return {
    subject: `${heading} ${from} ${data.buyer.name}`,
    text: [
      `${greeting} ${data.vendor.name},`,
      '',
      body,
      '',
      // A change still has to be delivered somewhere; a cancellation does not.
      ...(change ? emailDetails(data, language) : []),
      closing,
      data.buyer.name,
    ].join('\n'),
  };
}

const quantityFormat = new Intl.NumberFormat('de-AT', {
  maximumFractionDigits: 3,
});

const money = new Intl.NumberFormat('de-AT', {
  style: 'currency',
  currency: 'EUR',
});

/** Rounds in Decimal (half up) before formatting, so no float error reaches the cent. */
function formatMoney(value: Prisma.Decimal): string {
  return money.format(
    value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toNumber(),
  );
}

const unitMoney = new Intl.NumberFormat('de-AT', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 4,
});

/** A unit cost as ordered: up to 4 decimals (AUT-3264), never rounded to the cent. */
function formatUnitCost(value: Prisma.Decimal): string {
  return unitMoney.format(value.toNumber());
}

/** First vendor article number per catalog item (rows arrive oldest first). */
export function firstVendorArticleNumbers(
  articles: { catalog_item_id: string; vendor_article_no: string }[],
): Map<string, string> {
  const byItem = new Map<string, string>();
  for (const article of articles) {
    if (!byItem.has(article.catalog_item_id)) {
      byItem.set(article.catalog_item_id, article.vendor_article_no);
    }
  }
  return byItem;
}

interface OrderInput {
  order_number: string;
  createdAt: Date;
  expected_delivery_date: Date | null;
  supplier_note?: string | null;
  vendor: {
    name: string;
    email: string | null;
    own_customer_number: string | null;
    address_street?: string | null;
    address_zip?: string | null;
    address_city?: string | null;
    address_country?: string | null;
    vat_id?: string | null;
  };
  site: {
    name: string;
    address_street?: string | null;
    address_zip?: string | null;
    address_city?: string | null;
    legal_entity: {
      name: string;
      address_street: string | null;
      address_zip: string | null;
      address_city: string | null;
      email: string | null;
      phone: string | null;
    } | null;
  } | null;
  items: {
    id?: string;
    quantity_received?: unknown;
    catalog_item_id: string;
    quantity: unknown;
    quantity_replaced?: unknown;
    replaces?: unknown[];
    replaced_by?: {
      replacement_id: string;
      new_item_id: string;
      quantity: unknown;
    }[];
    unit_cost: unknown;
    catalog_item: { sku: string; name: string; unit: string };
  }[];
}

function buildBuyer(
  site: OrderInput['site'],
): PurchaseOrderDocumentData['buyer'] {
  const entity = site?.legal_entity;
  if (!entity) {
    return {
      name: site?.name ?? '',
      street: null,
      zipCity: null,
      email: null,
      phone: null,
    };
  }
  const zipCity = [entity.address_zip, entity.address_city]
    .filter(Boolean)
    .join(' ');
  return {
    name: entity.name,
    street: entity.address_street,
    zipCity: zipCity || null,
    email: entity.email,
    phone: entity.phone,
  };
}

function buildDelivery(
  site: OrderInput['site'],
): PurchaseOrderDocumentData['delivery'] {
  return {
    name: site?.name ?? '',
    street: site?.address_street || null,
    zipCity:
      [site?.address_zip, site?.address_city].filter(Boolean).join(' ') || null,
  };
}

type OrderLine = OrderInput['items'][number];

const decimal = (value: unknown) =>
  new Prisma.Decimal((value ?? 0) as Prisma.Decimal.Value);

/**
 * Ordered units of a line that arrived, also as a replacement part (AUT-4581). Units of a replacement count as far
 * as the scarcest of its new parts arrived.
 */
function deliveredUnits(
  item: OrderLine,
  byId: ReadonlyMap<string, OrderLine>,
): Prisma.Decimal {
  const replacements = new Map<string, NonNullable<OrderLine['replaced_by']>>();
  for (const link of item.replaced_by ?? []) {
    replacements.set(link.replacement_id, [
      ...(replacements.get(link.replacement_id) ?? []),
      link,
    ]);
  }
  let delivered = decimal(item.quantity_received);
  for (const links of replacements.values()) {
    const shares = links.map((link) => {
      const part = byId.get(link.new_item_id);
      if (!part) return new Prisma.Decimal(0);
      const ordered = decimal(part.quantity).plus(
        decimal(part.quantity_replaced),
      );
      if (ordered.lte(0)) return new Prisma.Decimal(0);
      return Prisma.Decimal.min(deliveredUnits(part, byId).div(ordered), 1);
    });
    delivered = delivered.plus(
      decimal(links[0].quantity).times(Prisma.Decimal.min(...shares)),
    );
  }
  return delivered.toDecimalPlaces(3);
}

/** What a cancellation takes back: the ordered units that did not arrive. */
function cancelledMark(
  ordered: Prisma.Decimal,
  delivered: Prisma.Decimal,
): PurchaseOrderLineMark | undefined {
  const open = ordered.minus(delivered);
  if (open.lte(0)) return undefined;
  return { kind: 'cancelled', open: quantityFormat.format(open.toNumber()) };
}

function changedMark(
  change: SupplierLineMark | undefined,
): PurchaseOrderLineMark | undefined {
  if (!change || change.kind === 'new') return change;
  const { quantityFrom, unitCostFrom } = change;
  return {
    kind: 'changed',
    quantityFrom:
      quantityFrom === undefined
        ? undefined
        : quantityFormat.format(Number(quantityFrom)),
    unitCostFrom:
      typeof unitCostFrom === 'string'
        ? formatUnitCost(new Prisma.Decimal(unitCostFrom))
        : unitCostFrom === null
          ? '–'
          : undefined,
  };
}

function lineMark(
  item: OrderLine,
  ordered: Prisma.Decimal,
  notice: PurchaseOrderNotice | undefined,
  byId: ReadonlyMap<string, OrderLine>,
): { mark?: PurchaseOrderLineMark } {
  const mark =
    notice?.kind === 'cancellation'
      ? cancelledMark(ordered, deliveredUnits(item, byId))
      : changedMark(notice?.changes?.marks.get(item.id ?? ''));
  return mark ? { mark } : {};
}

export function buildPurchaseOrderDocumentData(
  order: OrderInput,
  articleNoByItem: Map<string, string>,
  notice?: PurchaseOrderNotice,
  contact: PurchaseOrderDocumentData['contact'] = null,
): PurchaseOrderDocumentData {
  let total = new Prisma.Decimal(0);
  // AUT-4581: the document shows what was ordered; replacement lines are not part of the order.
  // A line left with nothing is a replacement taken back after its receipt was reversed.
  const ordered = order.items.filter(
    (item) =>
      !item.replaces?.length &&
      Number(item.quantity) + Number(item.quantity_replaced ?? 0) > 0,
  );
  const byId = new Map(order.items.map((item) => [item.id ?? '', item]));
  const lines = ordered.map((item, index) => {
    const quantity = new Prisma.Decimal(
      item.quantity as Prisma.Decimal.Value,
    ).plus((item.quantity_replaced ?? 0) as Prisma.Decimal.Value);
    const unitCost =
      item.unit_cost === null
        ? null
        : new Prisma.Decimal(item.unit_cost as Prisma.Decimal.Value);
    const lineTotal =
      unitCost === null ? null : lineNetAmount(quantity, unitCost);
    if (lineTotal !== null) total = total.plus(lineTotal);
    return {
      position: index + 1,
      vendorArticleNo: articleNoByItem.get(item.catalog_item_id) ?? null,
      sku: item.catalog_item.sku,
      name: item.catalog_item.name,
      quantity: quantityFormat.format(quantity.toNumber()),
      unit: germanUnitLabel(item.catalog_item.unit),
      unitCost: unitCost === null ? '–' : formatUnitCost(unitCost),
      lineTotal: lineTotal === null ? '–' : formatMoney(lineTotal),
      ...lineMark(item, quantity, notice, byId),
    };
  });
  const removed = (notice?.removedItems ?? []).map((item, index) => ({
    position: lines.length + index + 1,
    vendorArticleNo: articleNoByItem.get(item.id) ?? null,
    sku: item.sku,
    name: item.name,
    quantity: '0',
    unit: germanUnitLabel(item.unit),
    unitCost: '–',
    lineTotal: '–',
    mark: { kind: 'removed' } as const,
  }));
  return {
    orderNumber: order.order_number,
    createdAt: order.createdAt,
    buyer: buildBuyer(order.site),
    vendor: {
      name: order.vendor.name,
      email: order.vendor.email,
      customerNumber: order.vendor.own_customer_number,
      street: order.vendor.address_street ?? null,
      zipCity:
        [order.vendor.address_zip, order.vendor.address_city]
          .filter(Boolean)
          .join(' ') || null,
      country: order.vendor.address_country ?? null,
      vatId: order.vendor.vat_id ?? null,
    },
    delivery: buildDelivery(order.site),
    supplierNote: order.supplier_note || null,
    contact,
    lines: [...lines, ...removed],
    ...(notice ? { notice: notice.kind } : {}),
    total: formatMoney(total),
    deliveryDate: order.expected_delivery_date,
  };
}
