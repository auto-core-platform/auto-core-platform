import { Prisma } from '@prisma/client';
import type { DisplayLanguage } from '../common/i18n/display-language.js';
import { germanUnitLabel } from '../common/i18n/inventory-unit-i18n.js';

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

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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

export function buildPurchaseOrderHtml(
  data: PurchaseOrderDocumentData,
  language: DisplayLanguage,
): string {
  const t = PURCHASE_ORDER_LABELS[language];
  const e = escapeHtml;
  const buyerLines = [
    data.buyer.street,
    data.buyer.zipCity,
    data.buyer.email,
    data.buyer.phone,
  ]
    .filter((line): line is string => Boolean(line))
    .map((line) => `<div>${e(line)}</div>`)
    .join('');
  const vendorAddressLines = [
    data.vendor.street,
    data.vendor.zipCity,
    data.vendor.country,
    data.vendor.vatId ? `${t.vatId}: ${data.vendor.vatId}` : null,
  ]
    .filter((line): line is string => Boolean(line))
    .map((line) => `<div>${e(line)}</div>`)
    .join('');
  const rows = data.lines
    .map(
      (line) => `<tr>
        <td>${line.position}</td>
        <td>${e(line.vendorArticleNo ?? '–')}</td>
        <td>${e(line.sku)}</td>
        <td>${e(line.name)}</td>
        <td class="num">${e(line.quantity)} ${e(line.unit)}</td>
        <td class="num">${e(line.unitCost)}</td>
        <td class="num">${e(line.lineTotal)}</td>
      </tr>`,
    )
    .join('');
  return `<!doctype html>
<html lang="${language}"><head><meta charset="utf-8"><style>
  body { font-family: Helvetica, Arial, sans-serif; font-size: 10pt; color: #111; }
  header { display: flex; justify-content: space-between; margin-bottom: 24px; }
  h1 { font-size: 18pt; margin: 0 0 4px; }
  table { width: 100%; border-collapse: collapse; margin-top: 16px; }
  th, td { border-bottom: 1px solid #ccc; padding: 4px 6px; text-align: left; vertical-align: top; }
  .num { text-align: right; white-space: nowrap; }
  .sum { margin-top: 12px; text-align: right; font-weight: bold; }
  .meta { margin-top: 16px; }
</style></head><body>
  <header>
    <div><strong>${e(data.buyer.name)}</strong>${buyerLines}</div>
    <div><h1>${t.title} ${e(data.orderNumber)}</h1>
      <div>${t.date}: ${e(formatPurchaseOrderDate(data.createdAt, language))}</div></div>
  </header>
  <div><strong>${t.vendor}</strong><div>${e(data.vendor.name)}</div>
    ${vendorAddressLines}
    ${data.vendor.email ? `<div>${e(data.vendor.email)}</div>` : ''}
    ${data.vendor.customerNumber ? `<div>${t.account}: ${e(data.vendor.customerNumber)}</div>` : ''}</div>
  <table><thead><tr>
    <th>${t.pos}</th><th>${t.article}</th><th>${t.sku}</th><th>${t.description}</th>
    <th class="num">${t.qty}</th><th class="num">${t.unitPrice}</th><th class="num">${t.total}</th>
  </tr></thead><tbody>${rows}</tbody></table>
  <div class="sum">${t.sum}: ${e(data.total)}</div>
  <div class="meta">${t.delivery}: ${e(data.deliveryDate ? formatPurchaseOrderDate(data.deliveryDate, language, 'UTC') : t.deliveryAsAgreed)}</div>
</body></html>`;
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
  const lines = order.items.map((item, index) => {
    const quantity = new Prisma.Decimal(item.quantity as Prisma.Decimal.Value);
    const unitCost =
      item.unit_cost === null
        ? null
        : new Prisma.Decimal(item.unit_cost as Prisma.Decimal.Value);
    const lineTotal = unitCost === null ? null : quantity.mul(unitCost);
    if (lineTotal !== null) total = total.plus(lineTotal);
    return {
      position: index + 1,
      vendorArticleNo: articleNoByItem.get(item.catalog_item_id) ?? null,
      sku: item.catalog_item.sku,
      name: item.catalog_item.name,
      quantity: quantityFormat.format(quantity.toNumber()),
      unit: germanUnitLabel(item.catalog_item.unit),
      unitCost: unitCost === null ? '–' : formatMoney(unitCost),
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
