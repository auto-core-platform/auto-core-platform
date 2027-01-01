import type { DocumentNumberFormatter } from '../common/format/document-number-format.js';
import type {
  TypstBlock,
  TypstTableColumn,
  TypstTableRow,
} from '../pdf-typst/typst-document.types.js';
import type { InvoicePdfCopy } from './invoice-pdf-copy.js';
import {
  buildOrderingCustomerName,
  type FormatDate,
} from './invoice-pdf.content.js';
import type { InvoiceSnapshot } from './invoice-snapshot.js';

type Item = InvoiceSnapshot['items'][number];
type Delivery = NonNullable<InvoiceSnapshot['deliveries']>[number];

type DeliveriesTableInput = {
  snapshot: InvoiceSnapshot;
  copy: InvoicePdfCopy;
  numbers: DocumentNumberFormatter;
  formatDate: FormatDate;
};

/** One column: how its head and the cell of a line are made. */
type Column = Omit<TypstTableColumn, 'label'> & {
  labelKey: string;
  cell: (item: Item) => string;
};

function headingRow(
  { copy, formatDate }: DeliveriesTableInput,
  {
    number,
    date,
    ordering_customer: ordering,
    customer_order_number: customerOrderNumber,
  }: Delivery,
): TypstTableRow {
  const heading = copy.t('invoice.deliveryHeading', {
    number,
    date: formatDate(`${date}T00:00:00.000Z`),
  });
  const orderedBy =
    ordering &&
    `${copy.t('invoice.orderedByLabel')}: ${buildOrderingCustomerName(ordering)}`;
  const customerNumber =
    customerOrderNumber &&
    `${copy.t('invoice.customerOrderNumberLabel')}: ${customerOrderNumber}`;
  return {
    cells: [[heading, orderedBy, customerNumber].filter(Boolean).join(' · ')],
    style: 'group',
  };
}

function descriptionCell(copy: InvoicePdfCopy, item: Item): string {
  return item.part_number
    ? `${item.description}\n${copy.t('invoice.partNumberLabel')}: ${item.part_number}`
    : item.description;
}

function discountCell(numbers: DocumentNumberFormatter, item: Item): string {
  const { line_discount_type: type, line_discount_value: value } = item;
  if (!type || !value) return '';
  return type === 'PERCENTAGE'
    ? `${numbers.formatRate(value)} %`
    : numbers.formatAmount(value);
}

function columnsOf(
  { snapshot, copy, numbers }: DeliveriesTableInput,
  quantityText: (item: Item) => string,
): Column[] {
  const right = (
    labelKey: string,
    width_mm: number,
    cell: Column['cell'],
  ): Column => ({ labelKey, width_mm, align: 'right', cell });
  const hasDiscount = snapshot.items.some((item) => item.line_discount_type);
  return [
    {
      labelKey: 'invoice.descriptionHeader',
      width_mm: null,
      align: 'left',
      cell: (item) => descriptionCell(copy, item),
    },
    right('invoice.quantityHeader', 22, quantityText),
    right('invoice.unitPriceHeader', 25, (item) =>
      numbers.formatUnitPrice(item.unit_price),
    ),
    ...(hasDiscount
      ? [
          right('invoice.discountHeader', 22, (item) =>
            discountCell(numbers, item),
          ),
        ]
      : []),
    right('invoice.netLabel', 26, (item) =>
      numbers.formatAmount(item.line_total),
    ),
    right(
      'invoice.taxRateHeader',
      16,
      (item) => `${numbers.formatRate(item.tax_rate)} %`,
    ),
  ];
}

function itemsByDelivery(items: readonly Item[]): Map<string, Item[]> {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const id = item.delivery_id ?? '';
    const group = groups.get(id);
    if (group) group.push(item);
    else groups.set(id, [item]);
  }
  return groups;
}

/** AUT-4537: the lines of a collective invoice under the number and date of their delivery note. */
export function deliveriesTable(
  input: DeliveriesTableInput,
  quantityText: (item: Item) => string,
): TypstBlock {
  const { snapshot, copy } = input;
  const columns = columnsOf(input, quantityText);
  const groups = itemsByDelivery(snapshot.items);
  return {
    type: 'table',
    columns: columns.map(({ labelKey, width_mm, align }) => ({
      label: copy.t(labelKey),
      width_mm,
      align,
    })),
    rows: (snapshot.deliveries ?? []).flatMap((delivery) => [
      headingRow(input, delivery),
      ...(groups.get(delivery.id) ?? []).map((item) => ({
        cells: columns.map((column) => column.cell(item)),
      })),
    ]),
  };
}
