import { Prisma } from '@prisma/client';
import type { DisplayLanguage } from '../common/i18n/display-language.js';
import { germanUnitLabel } from '../common/i18n/inventory-unit-i18n.js';
import { lineNetAmount } from '../common/utils/unit-price.js';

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
  lines: {
    position: number;
    vendorArticleNo: string | null;
    sku: string;
    name: string;
    quantity: string;
    unit: string;
    unitCost: string;
    lineTotal: string;
  }[];
  total: string;
  /** Calendar date (`@db.Date`); null prints the "as agreed" wording. */
  deliveryDate: Date | null;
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
  },
} as const;

export function formatPurchaseOrderDate(
  date: Date,
  language: DisplayLanguage,
  timeZone = 'Europe/Vienna',
): string {
  return new Intl.DateTimeFormat(language === 'de' ? 'de-AT' : 'en-GB', {
    timeZone,
  }).format(date);
}

export function buildPurchaseOrderEmail(
  data: PurchaseOrderDocumentData,
  language: DisplayLanguage,
): { subject: string; text: string } {
  if (language === 'en') {
    return {
      subject: `Purchase order ${data.orderNumber} from ${data.buyer.name}`,
      text: [
        `Dear ${data.vendor.name},`,
        '',
        `please find our purchase order ${data.orderNumber} attached as PDF.`,
        '',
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
      'Freundliche Grüße',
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
    catalog_item_id: string;
    quantity: unknown;
    quantity_replaced?: unknown;
    replaces?: unknown[];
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

export function buildPurchaseOrderDocumentData(
  order: OrderInput,
  articleNoByItem: Map<string, string>,
): PurchaseOrderDocumentData {
  let total = new Prisma.Decimal(0);
  // AUT-4581: the document shows what was ordered; replacement lines are not part of the order.
  // A line left with nothing is a replacement taken back after its receipt was reversed.
  const ordered = order.items.filter(
    (item) =>
      !item.replaces?.length &&
      Number(item.quantity) + Number(item.quantity_replaced ?? 0) > 0,
  );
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
    };
  });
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
    lines,
    total: formatMoney(total),
    deliveryDate: order.expected_delivery_date,
  };
}
