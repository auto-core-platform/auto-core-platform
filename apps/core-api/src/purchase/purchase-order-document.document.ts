import type { DisplayLanguage } from '../common/i18n/display-language.js';
import {
  isoDay,
  plainBranding,
  type TypstBlock,
  type TypstDocument,
} from '../pdf-typst/typst-document.js';
import {
  PURCHASE_ORDER_LABELS,
  formatPurchaseOrderDate,
  type PurchaseOrderDocumentData,
} from './purchase-order-document.layout.js';

const present = (lines: (string | null)[]): string =>
  lines.filter((line): line is string => Boolean(line)).join('\n');

function partyBlocks(
  data: PurchaseOrderDocumentData,
  language: DisplayLanguage,
): TypstBlock[] {
  const t = PURCHASE_ORDER_LABELS[language];
  const { buyer, vendor } = data;
  return [
    {
      type: 'columns',
      widths: [1, 1],
      columns: [
        [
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
            text: `${t.title} ${data.orderNumber}`,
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
    { type: 'section', text: t.vendor },
    {
      type: 'text',
      text: present([
        vendor.name,
        vendor.street,
        vendor.zipCity,
        vendor.country,
        vendor.vatId ? `${t.vatId}: ${vendor.vatId}` : null,
        vendor.email,
        vendor.customerNumber ? `${t.account}: ${vendor.customerNumber}` : null,
      ]),
    },
  ];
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
      title: `${t.title} ${data.orderNumber}`,
      issued_on: isoDay(data.createdAt),
      footer: {
        label: `${t.title} ${data.orderNumber}`,
        page_numbers: true,
      },
      watermark: null,
      branding: plainBranding(),
      blocks: [
        { type: 'title', text: `${t.title} ${data.orderNumber}` },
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
              line.name,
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
      ],
    },
  };
}
