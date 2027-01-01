import { Prisma } from '@prisma/client';
import { createDocumentNumberFormatter } from '../../common/format/document-number-format.js';
import {
  formatLocaleForDisplayLanguage,
  type DisplayLanguage,
} from '../../common/i18n/display-language.js';
import { createPdfTranslator } from '../../common/i18n/pdf-i18n.js';
import {
  barcodeBlocks,
  isoDay,
  type TypstBlock,
  type TypstBranding,
  type TypstDocument,
  type TypstTableColumn,
} from '../../pdf-typst/typst-document.js';
import type {
  PickListRow,
  SalesOrderDocumentKind,
} from './sales-order-document.content.js';

/** What a delivery note prints of a line: no prices. */
export interface DeliveryNoteLine {
  sku: string;
  description: string;
  quantity: string;
  unit: string;
}

/** AUT-4530: the handover a numbered delivery note stands for, with its frozen lines. */
export interface NumberedDelivery {
  number: string;
  /** Calendar day, stored as midnight UTC. */
  day: Date;
  pickedUpBy: string | null;
  lines: DeliveryNoteLine[];
}

export interface SalesOrderDocumentLine extends DeliveryNoteLine {
  /** Printed unit price and discount text; only the order confirmation reads them. */
  unitPrice: Prisma.Decimal;
  discount: {
    type: 'PERCENTAGE' | 'FLAT_AMOUNT';
    value: Prisma.Decimal;
  } | null;
  taxRate: Prisma.Decimal;
  net: Prisma.Decimal;
}

export interface SalesOrderDocumentData {
  kind: SalesOrderDocumentKind;
  orderNumber: string;
  /** AUT-4910: the customer's order number; not on the pick list. */
  customerOrderNumber?: string | null;
  orderedAt: Date;
  printedAt: Date;
  /** Contract number the scanner reads; only the pick list prints it. */
  scannerNumber: string;
  /** Company letterhead lines; the first one is the company name. */
  seller: string[];
  recipient: string[];
  vehicle: string | null;
  branding: TypstBranding;
  logoPng?: Buffer;
  pickRows: PickListRow[];
  /** Set once the order is handed over: only then does the delivery note have its own number. */
  delivery: NumberedDelivery | null;
  /** Lines of the delivery note (goods only) or of the confirmation (all). */
  lines: SalesOrderDocumentLine[];
  totals: {
    net: Prisma.Decimal;
    tax: Prisma.Decimal;
    rounding: Prisma.Decimal;
    gross: Prisma.Decimal;
  };
}

const TITLE_KEY = {
  'pick-list': 'salesOrder.pickListTitle',
  'delivery-note': 'salesOrder.deliveryNoteTitle',
  'order-confirmation': 'salesOrder.orderConfirmationTitle',
} as const;

/** Numbers read as on the invoice, including up to four decimals of a unit price. */
function formats(locale: DisplayLanguage) {
  const formatLocale = formatLocaleForDisplayLanguage(locale);
  const numbers = createDocumentNumberFormatter(formatLocale);
  const date = new Intl.DateTimeFormat(formatLocale, {
    dateStyle: 'medium',
    timeZone: 'Europe/Vienna',
  });
  const day = new Intl.DateTimeFormat(formatLocale, {
    dateStyle: 'medium',
    timeZone: 'UTC',
  });
  return {
    money: (value: Prisma.Decimal) =>
      numbers.formatAmount(
        value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toString(),
      ),
    unitPrice: (value: Prisma.Decimal) =>
      numbers.formatUnitPrice(value.toDecimalPlaces(4).toString()),
    number: (value: Prisma.Decimal | string) =>
      numbers.formatQuantity(value.toString()),
    date: (value: Date) => date.format(value),
    /** A stored calendar day; a local time zone could print another one. */
    day: (value: Date) => day.format(value),
  };
}

type Context = {
  data: SalesOrderDocumentData;
  t: ReturnType<typeof createPdfTranslator>;
  format: ReturnType<typeof formats>;
};

/** The numbered title of a handover's delivery note; other documents are named after the order. */
function documentTitle({ data, t }: Pick<Context, 'data' | 't'>): string {
  return `${t(TITLE_KEY[data.kind])} ${data.delivery?.number ?? data.orderNumber}`;
}

function deliveryFields({ data, t, format }: Context) {
  const { delivery } = data;
  if (!delivery) return [];
  return [
    { label: t('salesOrder.deliveryNumber'), value: delivery.number },
    { label: t('salesOrder.deliveredAt'), value: format.day(delivery.day) },
    ...(delivery.pickedUpBy
      ? [{ label: t('salesOrder.pickedUpBy'), value: delivery.pickedUpBy }]
      : []),
  ];
}

function headerBlocks(context: Context): TypstBlock[] {
  const { data, t, format } = context;
  const [company, ...contact] = data.seller;
  const fields = [
    ...deliveryFields(context),
    { label: t('salesOrder.number'), value: data.orderNumber },
    ...(data.customerOrderNumber && data.kind !== 'pick-list'
      ? [
          {
            label: t('salesOrder.customerOrderNumber'),
            value: data.customerOrderNumber,
          },
        ]
      : []),
    { label: t('salesOrder.orderedAt'), value: format.date(data.orderedAt) },
    { label: t('salesOrder.printedAt'), value: format.date(data.printedAt) },
    ...(data.vehicle
      ? [{ label: t('salesOrder.vehicle'), value: data.vehicle }]
      : []),
  ];
  return [
    { type: 'text', text: company ?? '', style: 'strong' },
    { type: 'text', text: contact.join('\n') },
    { type: 'gap', mm: 3 },
    {
      type: 'title',
      text: data.delivery ? documentTitle(context) : t(TITLE_KEY[data.kind]),
    },
    {
      type: 'columns',
      widths: [1, 1],
      columns: [
        [
          { type: 'section', text: t('salesOrder.customer') },
          { type: 'text', text: data.recipient.join('\n') },
        ],
        [
          { type: 'fields', rows: fields },
          ...(data.kind === 'pick-list'
            ? barcodeBlocks(data.scannerNumber)
            : []),
        ],
      ],
    },
    { type: 'gap', mm: 4 },
  ];
}

type Column = [key: string, widthMm: number | null, align: 'left' | 'right'];

function table(
  { t }: Context,
  columns: Column[],
  rows: string[][],
  checkbox = false,
): TypstBlock {
  const head = columns.map(([key, width_mm, align]): TypstTableColumn => ({
    label: t(`salesOrder.${key}` as 'salesOrder.qty'),
    width_mm,
    align,
  }));
  const check: TypstTableColumn = {
    label: t('salesOrder.checked'),
    width_mm: 18,
    align: 'center',
    kind: 'checkbox',
  };
  return {
    type: 'table',
    columns: checkbox ? [...head, check] : head,
    rows: rows.map((cells) => ({ cells: checkbox ? [...cells, ''] : cells })),
  };
}

function pickListBlocks(context: Context): TypstBlock[] {
  const { data, format } = context;
  return [
    table(
      context,
      [
        ['bin', 28, 'left'],
        ['sku', 36, 'left'],
        ['description', null, 'left'],
        ['qty', 18, 'right'],
      ],
      data.pickRows.map((row) => [
        row.binCode ?? '–',
        row.sku,
        row.name,
        format.number(row.quantity),
      ]),
      true,
    ),
  ];
}

/** Position, part number and description open both customer tables. */
const lineCells = (line: DeliveryNoteLine, index: number) => [
  String(index + 1),
  line.sku,
  line.description,
];

function quantityCell(line: DeliveryNoteLine, { format }: Context) {
  return `${format.number(line.quantity)} ${line.unit}`.trim();
}

function deliveryNoteBlocks(context: Context): TypstBlock[] {
  const { data } = context;
  return [
    table(
      context,
      [
        ['pos', 12, 'left'],
        ['sku', 36, 'left'],
        ['description', null, 'left'],
        ['qty', 24, 'right'],
      ],
      (data.delivery?.lines ?? data.lines).map((line, index) => [
        ...lineCells(line, index),
        quantityCell(line, context),
      ]),
    ),
  ];
}

function discountText(
  line: SalesOrderDocumentLine,
  { format }: Context,
): string {
  if (!line.discount) return '';
  return line.discount.type === 'PERCENTAGE'
    ? `${format.number(line.discount.value)} %`
    : format.money(line.discount.value);
}

function confirmationBlocks(context: Context): TypstBlock[] {
  const { data, t, format } = context;
  const { totals } = data;
  return [
    table(
      context,
      [
        ['pos', 10, 'left'],
        ['sku', 26, 'left'],
        ['description', null, 'left'],
        ['qty', 18, 'right'],
        ['unitPrice', 22, 'right'],
        ['discount', 18, 'right'],
        ['taxRate', 14, 'right'],
        ['lineNet', 24, 'right'],
      ],
      data.lines.map((line, index) => [
        ...lineCells(line, index),
        quantityCell(line, context),
        format.unitPrice(line.unitPrice),
        discountText(line, context),
        `${format.number(line.taxRate)} %`,
        format.money(line.net),
      ]),
    ),
    {
      type: 'totals',
      rows: [
        { label: t('salesOrder.net'), value: format.money(totals.net) },
        { label: t('salesOrder.vat'), value: format.money(totals.tax) },
        ...(totals.rounding.isZero()
          ? []
          : [
              {
                label: t('salesOrder.rounding'),
                value: format.money(totals.rounding),
              },
            ]),
        {
          label: t('salesOrder.gross'),
          value: format.money(totals.gross),
          strong: true,
        },
      ],
    },
  ];
}

const BODY = {
  'pick-list': pickListBlocks,
  'delivery-note': deliveryNoteBlocks,
  'order-confirmation': confirmationBlocks,
} as const;

export function buildSalesOrderDocument(
  tenantId: string,
  data: SalesOrderDocumentData,
  locale: DisplayLanguage,
): TypstDocument {
  const t = createPdfTranslator(locale);
  const context = { data, t, format: formats(locale) };
  const title = documentTitle(context);
  return {
    logoPng: data.logoPng,
    substituteUnsupported: true,
    snapshot: {
      schema_version: 2,
      tenant_id: tenantId,
      locale,
      title,
      issued_on: isoDay(data.printedAt),
      footer: { label: title, page_numbers: true },
      watermark: null,
      branding: data.branding,
      blocks: [...headerBlocks(context), ...BODY[data.kind](context)],
    },
  };
}
