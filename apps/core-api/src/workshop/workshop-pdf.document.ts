import type { DisplayLanguage, WorkshopOrderStatus } from '@prisma/client';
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
import {
  workshopPlanningBlocks,
  workshopTaskAssignmentBlocks,
} from './workshop-pdf-planning.document.js';
import { isOrderEditable } from './workshop-order.helpers.js';
import type { WorkshopOrderForPdf } from './workshop-pdf.types.js';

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
  order: WorkshopOrderForPdf,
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
      // An empty box the mechanic ticks on paper.
      { type: 'checklist', items: [{ label: task.title, checked: false }] },
      ...workshopTaskAssignmentBlocks(order, task, copy),
      ...notes,
      ...table,
    ],
  };
  // The template keeps the card on one page when it fits there.
  return { type: 'keep', blocks: [card] };
}

function taskBlocks(
  order: WorkshopOrderForPdf,
  copy: WorkshopPdfCopy,
  documentLocale: DisplayLanguage,
): TypstBlock[] {
  // AUT-3886: the job card holds approved work only.
  const tasks = (order.tasks ?? []).filter(
    (task) => !task.customer_declined_at,
  );
  return [
    { type: 'section', text: copy.tasksSectionTitle },
    ...(tasks.length
      ? tasks.map((task) => taskBlock(order, task, copy, documentLocale))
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

/** AUT-4041: where the key hangs, above everything the mechanic reads. */
function keyTagBlocks(
  keyTag: string | null | undefined,
  copy: WorkshopPdfCopy,
): TypstBlock[] {
  if (!keyTag) return [];
  return [
    { type: 'text', text: `${copy.keyTagLabel}: ${keyTag}`, style: 'strong' },
  ];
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
  // The job card goes to the mechanic: the workshop note is on it, the office's internal notes are not (AUT-3207).
  const noteText = order.workshop_note?.trim();
  const workshopNote: TypstBlock[] = noteText
    ? [
        {
          type: 'box',
          blocks: [
            { type: 'text', text: copy.workshopNoteTitle, style: 'strong' },
            { type: 'text', text: noteText },
          ],
        },
      ]
    : [];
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
    // Text nobody can correct any more: a signed check-in, or an order that can no longer be edited.
    substituteUnsupported:
      Boolean(order.check_in) ||
      !isOrderEditable({
        status: order.status as WorkshopOrderStatus,
        purpose: order.purpose,
      }),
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
        ...keyTagBlocks(order.key_tag, copy),
        ...workshopPlanningBlocks(order, copy, documentLocale),
        {
          type: 'columns',
          columns: [customerBlocks(order, copy), vehicleBlocks(order, copy)],
        },
        ...workshopNote,
        ...reportedIssue,
        ...taskBlocks(order, copy, documentLocale),
        ...checkIn.blocks,
        ...closingBlocks(order, copy, { ...options, renderMode }),
      ],
    },
  };
}
