import {
  CreditNoteStatus,
  InvoiceStatus,
  Prisma,
  TransactionType,
  WorkshopLineItemType,
} from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { laborLineHours } from '../../common/labor/labor-line-hours.js';
import { loadSplitHours } from '../../workshop/workshop-kpi-split-hours.js';
import type { RevenueReportDocument } from '../finance-revenue-report.types.js';
import { customerName } from '../receivables/receivables-items.js';
import {
  shareInvoiceCost,
  shareLineCost,
  type StockIssue,
} from './gross-profit.cost.js';
import { loadDeliveryCosts } from './gross-profit.delivery-cost.js';
import type { CreditFacts, ItemFacts } from './gross-profit.entries.js';
import { toLineSiblings } from './gross-profit.siblings.js';
import type { ItemCost } from './gross-profit.types.js';

const FINAL_STATUSES = [
  InvoiceStatus.FINALIZED,
  InvoiceStatus.ISSUED,
  InvoiceStatus.PAID,
];

export type DocumentHeader = {
  number: string;
  date: Date;
  customerName: string;
};

const CUSTOMER_SELECT = {
  select: { company_name: true, first_name: true, last_name: true },
} as const;

function invoiceSelect(tenantId: string) {
  return {
    id: true,
    invoice_number: true,
    date: true,
    origin: true,
    workshop_order_id: true,
    customer: CUSTOMER_SELECT,
    workshop_order: {
      select: {
        tasks: {
          where: { tenant_id: tenantId },
          select: {
            cost_bearer: true,
            line_items: {
              where: { tenant_id: tenantId },
              select: {
                id: true,
                type: true,
                quantity: true,
                is_fixed_price: true,
                standard_aw: true,
                cost_bearer: true,
                customer_share_pct: true,
              },
            },
          },
        },
      },
    },
    items: {
      where: { tenant_id: tenantId },
      select: {
        id: true,
        quantity: true,
        catalog_item_id: true,
        workshop_task_line_item_id: true,
        workshop_task_line_item: {
          select: {
            type: true,
            quantity: true,
            is_fixed_price: true,
            standard_aw: true,
          },
        },
      },
    },
  } satisfies Prisma.InvoiceSelect;
}

type InvoiceRow = Prisma.InvoiceGetPayload<{
  select: ReturnType<typeof invoiceSelect>;
}>;

function creditSelect(tenantId: string) {
  return {
    id: true,
    credit_number: true,
    date: true,
    reversal_number: true,
    reversal_date: true,
    original_invoice_id: true,
    items: {
      where: { tenant_id: tenantId },
      select: { original_invoice_item_id: true, quantity: true },
    },
  } satisfies Prisma.CreditNoteSelect;
}

type CreditRow = Prisma.CreditNoteGetPayload<{
  select: ReturnType<typeof creditSelect>;
}>;

function creditHeader(
  note: CreditRow,
  reversal: boolean,
  customer: string,
): DocumentHeader {
  return {
    number: (reversal ? note.reversal_number : note.credit_number) ?? '',
    date: (reversal ? note.reversal_date : note.date) ?? note.date,
    customerName: customer,
  };
}

function headersOf(
  documents: readonly RevenueReportDocument[],
  invoices: ReadonlyMap<string, InvoiceRow>,
  credits: ReadonlyMap<string, CreditRow>,
): Map<string, DocumentHeader> {
  return new Map(
    documents.flatMap((document): Array<[string, DocumentHeader]> => {
      const key = `${document.kind}:${document.id}`;
      if (document.kind === 'invoice') {
        const invoice = invoices.get(document.id);
        return invoice
          ? [
              [
                key,
                {
                  number: invoice.invoice_number ?? '',
                  date: invoice.date,
                  customerName: customerName(invoice.customer),
                },
              ],
            ]
          : [];
      }
      const note = credits.get(document.id);
      const original = note && invoices.get(note.original_invoice_id);
      return note && original
        ? [
            [
              key,
              creditHeader(
                note,
                document.kind === 'credit_note_reversal',
                customerName(original.customer),
              ),
            ],
          ]
        : [];
    }),
  );
}

/** A fixed-price line bills units, so each one stands for the stored hours (AUT-4352). */
function fixedUnitHours(
  line: InvoiceRow['items'][number]['workshop_task_line_item'],
) {
  return line?.is_fixed_price
    ? { hoursPerUnit: laborLineHours({ ...line, quantity: 1 }) }
    : {};
}

function itemFacts(invoices: Iterable<InvoiceRow>): Map<string, ItemFacts> {
  const facts = new Map<string, ItemFacts>();
  for (const invoice of invoices) {
    for (const item of invoice.items) {
      facts.set(item.id, {
        quantity: item.quantity,
        catalogItemId: item.catalog_item_id,
        lineType: item.workshop_task_line_item?.type ?? null,
        ...fixedUnitHours(item.workshop_task_line_item),
        workshop: invoice.workshop_order_id !== null,
      });
    }
  }
  return facts;
}

function creditFacts(credits: Iterable<CreditRow>): Map<string, CreditFacts> {
  return new Map(
    [...credits].map((note) => [
      note.id,
      {
        quantities: new Map(
          note.items.map((item) => [
            item.original_invoice_item_id,
            item.quantity,
          ]),
        ),
      },
    ]),
  );
}

function groupByLine<T>(
  rows: readonly T[],
  lineIdOf: (row: T) => string | null | undefined,
): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const lineId = lineIdOf(row) ?? '';
    groups.set(lineId, [...(groups.get(lineId) ?? []), row]);
  }
  return groups;
}

const lineSiblingSelect = {
  id: true,
  workshop_task_line_item_id: true,
  quantity: true,
  unit_price: true,
  line_total: true,
  invoice: {
    select: {
      status: true,
      cost_bearer: true,
      billing_round: true,
      fully_credited_at: true,
    },
  },
  workshop_task_line_item: {
    select: {
      cost_bearer: true,
      customer_share_pct: true,
      workshop_task: { select: { cost_bearer: true } },
    },
  },
} satisfies Prisma.InvoiceItemSelect;

/** Cost of the workshop parts: what the stock issued for the order line (returns netted). */
async function loadLineCosts(
  prisma: PrismaService,
  tenantId: string,
  lineQuantities: ReadonlyMap<string, Prisma.Decimal>,
): Promise<Map<string, ItemCost>> {
  if (lineQuantities.size === 0) return new Map();
  const lineIds = [...lineQuantities.keys()];
  const [issues, siblings] = await Promise.all([
    // site-scope-exempt: the issue belongs to the order line, whose invoice is already site-scoped
    prisma.inventoryTransaction.findMany({
      where: {
        tenant_id: tenantId,
        type: TransactionType.WORKSHOP_CONSUMPTION,
        parts_reservation: { workshop_task_line_item_id: { in: lineIds } },
      },
      select: {
        quantity: true,
        cost_basis: true,
        createdAt: true,
        parts_reservation: { select: { workshop_task_line_item_id: true } },
      },
    }),
    prisma.invoiceItem.findMany({
      where: {
        tenant_id: tenantId,
        workshop_task_line_item_id: { in: lineIds },
        // A draft holds its payer's share, so issuing it later leaves earlier months as they are.
        invoice: {
          is: {
            tenant_id: tenantId,
            status: { in: [InvoiceStatus.DRAFT, ...FINAL_STATUSES] },
          },
        },
      },
      select: lineSiblingSelect,
    }),
  ]);
  const issuesByLine = groupByLine(
    issues,
    (issue) => issue.parts_reservation?.workshop_task_line_item_id,
  );
  const siblingsByLine = groupByLine(
    siblings,
    (item) => item.workshop_task_line_item_id,
  );
  return new Map(
    [...siblingsByLine].flatMap(([lineId, lines]) => [
      ...shareLineCost(
        toLineSiblings(lines),
        issuesByLine.get(lineId) ?? [],
        lineQuantities.get(lineId) as Prisma.Decimal,
      ),
    ]),
  );
}

type ArticleLines = {
  invoiceNumber: string;
  catalogItemId: string;
  items: Array<{ id: string; quantity: Prisma.Decimal }>;
};

/** Article lines without a costed order line: their cost is the sale issue of the invoice. */
function articleLinesOf(
  invoices: Iterable<InvoiceRow>,
  costed: ReadonlyMap<string, ItemCost>,
): Map<string, ArticleLines> {
  const groups = new Map<string, ArticleLines>();
  for (const invoice of invoices) {
    if (!invoice.invoice_number) continue;
    for (const item of invoice.items) {
      const type = item.workshop_task_line_item?.type;
      if (!item.catalog_item_id || type === WorkshopLineItemType.LABOR)
        continue;
      if (costed.get(item.id)?.coverage.gt(0)) continue;
      const key = `${invoice.invoice_number}|${item.catalog_item_id}`;
      const group = groups.get(key) ?? {
        invoiceNumber: invoice.invoice_number,
        catalogItemId: item.catalog_item_id,
        items: [],
      };
      group.items.push({ id: item.id, quantity: item.quantity });
      groups.set(key, group);
    }
  }
  return groups;
}

async function loadSaleCosts(
  prisma: PrismaService,
  tenantId: string,
  groups: ReadonlyMap<string, ArticleLines>,
): Promise<Map<string, ItemCost>> {
  if (groups.size === 0) return new Map();
  const values = [...groups.values()];
  // site-scope-exempt: the issue carries the number of an already site-scoped invoice
  const issues = await prisma.inventoryTransaction.findMany({
    where: {
      tenant_id: tenantId,
      type: TransactionType.SALE_ISSUE,
      reference_id: { in: [...new Set(values.map((g) => g.invoiceNumber))] },
      item_id: { in: [...new Set(values.map((g) => g.catalogItemId))] },
    },
    select: {
      reference_id: true,
      item_id: true,
      quantity: true,
      cost_basis: true,
    },
  });
  const issuesByGroup = new Map<string, StockIssue[]>();
  for (const issue of issues) {
    const key = `${issue.reference_id}|${issue.item_id}`;
    issuesByGroup.set(key, [...(issuesByGroup.get(key) ?? []), issue]);
  }
  return new Map(
    [...groups].flatMap(([key, group]) => [
      ...shareInvoiceCost(group.items, issuesByGroup.get(key) ?? []),
    ]),
  );
}

function orderLineQuantities(
  invoices: Iterable<InvoiceRow>,
): Map<string, Prisma.Decimal> {
  const quantities = new Map<string, Prisma.Decimal>();
  for (const invoice of invoices) {
    for (const item of invoice.items) {
      const line = item.workshop_task_line_item;
      if (
        item.workshop_task_line_item_id &&
        line?.type === WorkshopLineItemType.PART
      ) {
        quantities.set(item.workshop_task_line_item_id, line.quantity);
      }
    }
  }
  return quantities;
}

/**
 * Everything behind the revenue documents that the cost and hours need. Vehicle sale documents
 * take their cost from the margin report, so only their header is read.
 */
export async function loadGrossProfitData(
  prisma: PrismaService,
  tenantId: string,
  documents: readonly RevenueReportDocument[],
) {
  const noteIds = documents
    .filter((document) => document.kind !== 'invoice')
    .map((document) => document.id);
  const creditRows = await prisma.creditNote.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: noteIds },
      status: { in: [CreditNoteStatus.FINALIZED, CreditNoteStatus.REVERSED] },
    },
    select: creditSelect(tenantId),
  });
  const invoiceIds = [
    ...documents
      .filter((document) => document.kind === 'invoice')
      .map((document) => document.id),
    ...creditRows.map((note) => note.original_invoice_id),
  ];
  const invoiceRows = await prisma.invoice.findMany({
    where: { tenant_id: tenantId, id: { in: invoiceIds } },
    select: invoiceSelect(tenantId),
  });
  const invoices = new Map(invoiceRows.map((row) => [row.id, row]));
  const credits = new Map(creditRows.map((row) => [row.id, row]));
  const vehicleIds = new Set(
    documents
      .filter((document) => document.source === 'vehicle_sales')
      .map((document) => `${document.kind}:${document.id}`),
  );
  const stockInvoices = invoiceRows.filter(
    (row) => !vehicleIds.has(`invoice:${row.id}`),
  );
  const lineCosts = await loadLineCosts(
    prisma,
    tenantId,
    orderLineQuantities(stockInvoices),
  );
  const saleCosts = await loadSaleCosts(
    prisma,
    tenantId,
    articleLinesOf(
      stockInvoices.filter((row) => !row.origin),
      lineCosts,
    ),
  );
  const deliveryCosts = await loadDeliveryCosts(
    prisma,
    tenantId,
    stockInvoices
      .filter((row) => row.origin)
      .flatMap((row) => row.items.map((item) => item.id)),
  );
  const creditedInvoices = new Map(
    creditRows.flatMap((note) => {
      const original = invoices.get(note.original_invoice_id);
      return original ? [[note.id, original] as const] : [];
    }),
  );
  const hours = await loadSplitHours(
    prisma,
    tenantId,
    {
      invoices: stockInvoices,
      creditNotes: [...creditedInvoices.values()].map((original) => ({
        original_invoice: original,
      })),
    },
    FINAL_STATUSES,
  );
  return {
    headers: headersOf(documents, invoices, credits),
    items: itemFacts(invoiceRows),
    credits: creditFacts(creditRows),
    costs: new Map([...lineCosts, ...saleCosts, ...deliveryCosts]),
    hours,
  };
}
