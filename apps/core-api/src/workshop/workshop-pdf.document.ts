import type { DisplayLanguage } from '@prisma/client';
import { createDocumentNumberFormatter } from '../common/format/document-number-format.js';
import { formatLocaleForDisplayLanguage } from '../common/i18n/display-language.js';
import { createPdfTranslator } from '../common/i18n/pdf-i18n.js';
import type { PdfRenderMode } from '../common/i18n/pdf-render-mode.js';
import { workshopContractNumber } from '../integrations/autoscan/orders/order-number.js';
import type { InvoiceSnapshot } from '../invoices/invoice-snapshot.js';
import {
  barcodeBlocks,
  isoDay,
  letterheadBranding,
  plainBranding,
  type TypstBlock,
  type TypstDocument,
} from '../pdf-typst/typst-document.js';
import { buildWorkshopCheckInBlocks } from './workshop-pdf-check-in.document.js';
import {
  getWorkshopPdfCopy,
  type WorkshopPdfCopy,
} from './workshop-pdf-copy.js';
import {
  workshopCustomerCityLine,
  workshopCustomerName,
  workshopFuelText,
  workshopLineQuantityText,
  workshopOdometerText,
  workshopVehicleHeading,
} from './workshop-pdf.content.js';
import type { WorkshopOrderForPdf } from './workshop-pdf.types.js';

/** Small task cards are kept on one page; bigger ones may break. */
const KEEP_MAX_LINES = 12;
const KEEP_MAX_NOTE_CHARS = 800;

export type WorkshopDocumentOptions = {
  tenantId: string;
  documentLocale: DisplayLanguage;
  renderMode?: PdfRenderMode;
  branding?: InvoiceSnapshot['branding'];
  logoPng?: Buffer;
  /** Creation day of the PDF. */
  issuedAt: Date;
};

function customerBlocks(
  order: WorkshopOrderForPdf,
  copy: WorkshopPdfCopy,
): TypstBlock[] {
  const { customer } = order;
  const lines = [
    workshopCustomerCityLine(customer),
    customer?.phone ? `${copy.phoneLabel}: ${customer.phone}` : '',
    customer?.email ? `${copy.emailLabel}: ${customer.email}` : '',
  ].filter(Boolean);
  return [
    { type: 'section', text: copy.customerSectionTitle },
    { type: 'text', text: workshopCustomerName(customer), style: 'strong' },
    { type: 'text', text: lines.join('\n') },
  ];
}

function vehicleBlocks(
  order: WorkshopOrderForPdf,
  copy: WorkshopPdfCopy,
): TypstBlock[] {
  const { vehicle } = order;
  const rows = [
    ...(vehicle?.vin ? [{ label: copy.vinLabel, value: vehicle.vin }] : []),
    ...(vehicle?.plate
      ? [{ label: copy.plateLabel, value: vehicle.plate }]
      : []),
    { label: copy.odometerLabel, value: workshopOdometerText(order.odometer) },
    { label: copy.fuelLevelLabel, value: workshopFuelText(order.fuel_level) },
  ];
  return [
    { type: 'section', text: copy.vehicleSectionTitle },
    { type: 'text', text: workshopVehicleHeading(vehicle), style: 'strong' },
    { type: 'fields', rows },
  ];
}

function taskBlock(
  task: WorkshopOrderForPdf['tasks'][number],
  copy: WorkshopPdfCopy,
  documentLocale: DisplayLanguage,
): TypstBlock {
  const numbers = createDocumentNumberFormatter(
    formatLocaleForDisplayLanguage(documentLocale),
  );
  const lines = task.line_items ?? [];
  const notes: TypstBlock[] = task.mechanic_notes
    ? [
        {
          type: 'text',
          text: `${copy.mechanicNotesLabel}:\n${task.mechanic_notes}`,
        },
      ]
    : [];
  const table: TypstBlock[] = lines.length
    ? [
        {
          type: 'table',
          columns: [
            { label: copy.lineItemTypeHeader, width_mm: 22, align: 'left' },
            { label: copy.lineItemNoHeader, width_mm: 32, align: 'left' },
            {
              label: copy.lineItemDescriptionHeader,
              width_mm: null,
              align: 'left',
            },
            { label: copy.lineItemQtyHeader, width_mm: 18, align: 'right' },
          ],
          rows: lines.map((line) => ({
            cells: [
              (copy.lineItemTypeLabels[line.type] ?? line.type) || '—',
              line.item_no || '—',
              line.description || '—',
              workshopLineQuantityText(line.quantity, numbers),
            ],
          })),
        },
      ]
    : [];
  const card: TypstBlock = {
    type: 'box',
    blocks: [
      { type: 'text', text: task.title, style: 'strong' },
      ...notes,
      ...table,
    ],
  };
  const fitsOnePage =
    lines.length <= KEEP_MAX_LINES &&
    (task.mechanic_notes?.length ?? 0) <= KEEP_MAX_NOTE_CHARS;
  return fitsOnePage ? { type: 'keep', blocks: [card] } : card;
}

function taskBlocks(
  order: WorkshopOrderForPdf,
  copy: WorkshopPdfCopy,
  documentLocale: DisplayLanguage,
): TypstBlock[] {
  const tasks = order.tasks ?? [];
  return [
    { type: 'section', text: copy.tasksSectionTitle },
    ...(tasks.length
      ? tasks.map((task) => taskBlock(task, copy, documentLocale))
      : [
          {
            type: 'text',
            text: copy.noTasksMessage,
            style: 'muted',
          } as const,
        ]),
  ];
}

function closingBlocks(
  order: WorkshopOrderForPdf,
  copy: WorkshopPdfCopy,
  { documentLocale, renderMode }: WorkshopDocumentOptions,
): TypstBlock[] {
  const notes: TypstBlock[] = order.notes
    ? [
        { type: 'section', text: copy.internalNotesTitle },
        { type: 'text', text: order.notes },
      ]
    : [];
  const legalNotice: TypstBlock[] =
    renderMode === 'localized' && documentLocale !== 'de'
      ? [
          {
            type: 'box',
            blocks: [
              {
                type: 'text',
                text: createPdfTranslator(documentLocale)(
                  'legal.authoritativeGermanNotice',
                ),
                style: 'small',
              },
            ],
          },
        ]
      : [];
  return [
    ...notes,
    ...legalNotice,
    { type: 'gap', mm: 8 },
    {
      type: 'text',
      // The translated line spaces its two fields with HTML entities.
      text: copy.footerSignatureLine.replaceAll('&nbsp;', ' '),
      style: 'muted',
    },
  ];
}

/** Code 128 of the contract number (`W:` + order number, ADR-0044 §10), labelled with the order number. */
function barcode(orderNumber: string): TypstBlock[] {
  return barcodeBlocks(workshopContractNumber(orderNumber)).map((block) =>
    block.type === 'barcode'
      ? { ...block, value: orderNumber, align: 'left' }
      : block,
  );
}

/** The job card with its check-in evidence as a document. */
export async function buildWorkshopOrderDocument(
  order: WorkshopOrderForPdf,
  options: WorkshopDocumentOptions,
): Promise<TypstDocument> {
  const { documentLocale, renderMode = 'legacy', branding } = options;
  const copy = getWorkshopPdfCopy(documentLocale, renderMode);
  const orderNumber = order.order_number ?? order.id;
  const checkIn = order.check_in
    ? await buildWorkshopCheckInBlocks(
        order.check_in,
        documentLocale,
        renderMode,
      )
    : { blocks: [], images: {} };
  const reportedIssue: TypstBlock[] = order.reported_issue
    ? [
        {
          type: 'box',
          blocks: [
            { type: 'text', text: copy.reportedIssueTitle, style: 'strong' },
            { type: 'text', text: order.reported_issue },
          ],
        },
      ]
    : [];
  return {
    logoPng: branding?.logo ? options.logoPng : undefined,
    images: checkIn.images,
    snapshot: {
      schema_version: 2,
      tenant_id: options.tenantId,
      locale: documentLocale,
      title: orderNumber,
      issued_on: isoDay(options.issuedAt),
      footer: {
        label: copy.footerDocumentLabel(orderNumber),
        page_numbers: true,
      },
      watermark: null,
      branding: branding ? letterheadBranding(branding) : plainBranding(),
      blocks: [
        {
          type: 'title',
          text: copy.jobCardTitle,
          aside: copy.internalDocumentBadge,
        },
        {
          type: 'text',
          text: `${copy.orderLabel}: ${orderNumber}`,
          style: 'muted',
        },
        ...barcode(orderNumber),
        {
          type: 'columns',
          columns: [customerBlocks(order, copy), vehicleBlocks(order, copy)],
        },
        ...reportedIssue,
        ...taskBlocks(order, copy, documentLocale),
        ...checkIn.blocks,
        ...closingBlocks(order, copy, { ...options, renderMode }),
      ],
    },
  };
}
