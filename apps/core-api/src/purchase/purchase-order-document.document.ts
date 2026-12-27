import type { DisplayLanguage } from '../common/i18n/display-language.js';
import {
  isoDay,
  plainBranding,
  type TypstBlock,
  type TypstDocument,
} from '../pdf-typst/typst-document.js';
import {
  PURCHASE_ORDER_LABELS,
  formatPurchaseOrderContact,
  formatPurchaseOrderDate,
  formatPurchaseOrderLineMark,
  purchaseOrderTitle,
  type PurchaseOrderDocumentData,
} from './purchase-order-document.data.js';

const present = (lines: (string | null)[]): string =>
  lines.filter((line): line is string => Boolean(line)).join('\n');

function partyBlocks(
  data: PurchaseOrderDocumentData,
  language: DisplayLanguage,
): TypstBlock[] {
  const t = PURCHASE_ORDER_LABELS[language];
  const { buyer, vendor, delivery } = data;
  return [
    {
      type: 'columns',
      widths: [1, 1],
      columns: [
        [
          { type: 'text', text: t.billTo },
          { type: 'text', text: buyer.name, style: 'strong' },
          {
            type: 'text',
            text: present([
              buyer.street,
              buyer.zipCity,
              buyer.email,
              buyer.phone,
            ]),
          },
        ],
        [
          {
            type: 'text',
            text: `${purchaseOrderTitle(data, language)} ${data.orderNumber}`,
            style: 'strong',
            align: 'right',
          },
          {
            type: 'text',
            text: `${t.date}: ${formatPurchaseOrderDate(data.createdAt, language)}`,
            align: 'right',
          },
        ],
      ],
    },
    { type: 'gap', mm: 4 },
    {
      type: 'columns',
      widths: [1, 1],
      columns: [
        [
          { type: 'text', text: t.vendor },
          {
            type: 'text',
            text: present([
              vendor.name,
              vendor.street,
              vendor.zipCity,
              vendor.country,
              vendor.vatId ? `${t.vatId}: ${vendor.vatId}` : null,
              vendor.email,
              vendor.customerNumber
                ? `${t.account}: ${vendor.customerNumber}`
                : null,
            ]),
          },
        ],
        [
          { type: 'text', text: t.shipTo },
          { type: 'text', text: delivery.name, style: 'strong' },
          {
            type: 'text',
            text: present([delivery.street, delivery.zipCity]),
          },
        ],
      ],
    },
  ];
}

function closingBlocks(
  data: PurchaseOrderDocumentData,
  language: DisplayLanguage,
): TypstBlock[] {
  const t = PURCHASE_ORDER_LABELS[language];
  const lines = present([
    data.supplierNote ? `${t.note}: ${data.supplierNote}` : null,
    data.contact
      ? `${t.contact}: ${formatPurchaseOrderContact(data.contact)}`
      : null,
  ]);
  return lines ? [{ type: 'text', text: lines }] : [];
}

export function buildPurchaseOrderDocument(
  tenantId: string,
  data: PurchaseOrderDocumentData,
  language: DisplayLanguage,
): TypstDocument {
  const t = PURCHASE_ORDER_LABELS[language];
  return {
    snapshot: {
      schema_version: 2,
      tenant_id: tenantId,
      locale: language,
      title: `${purchaseOrderTitle(data, language)} ${data.orderNumber}`,
      issued_on: isoDay(data.createdAt),
      footer: {
        label: `${purchaseOrderTitle(data, language)} ${data.orderNumber}`,
        page_numbers: true,
      },
      watermark: null,
      branding: plainBranding(),
      blocks: [
        {
          type: 'title',
          text: `${purchaseOrderTitle(data, language)} ${data.orderNumber}`,
        },
        ...partyBlocks(data, language),
        { type: 'gap', mm: 4 },
        {
          type: 'table',
          columns: [
            { label: t.pos, width_mm: 11, align: 'left' },
            { label: t.article, width_mm: 30, align: 'left' },
            { label: t.sku, width_mm: 24, align: 'left' },
            { label: t.description, width_mm: null, align: 'left' },
            { label: t.qty, width_mm: 20, align: 'right' },
            { label: t.unitPrice, width_mm: 22, align: 'right' },
            { label: t.total, width_mm: 24, align: 'right' },
          ],
          rows: data.lines.map((line) => ({
            cells: [
              String(line.position),
              line.vendorArticleNo ?? '–',
              line.sku,
              line.mark
                ? `${line.name} – ${formatPurchaseOrderLineMark(line.mark, language)}`
                : line.name,
              `${line.quantity} ${line.unit}`,
              line.unitCost,
              line.lineTotal,
            ],
          })),
        },
        {
          type: 'totals',
          rows: [{ label: t.sum, value: data.total, strong: true }],
        },
        {
          type: 'text',
          text: `${t.delivery}: ${
            data.deliveryDate
              ? formatPurchaseOrderDate(data.deliveryDate, language, 'UTC')
              : t.deliveryAsAgreed
          }`,
        },
        ...closingBlocks(data, language),
      ],
    },
  };
}
