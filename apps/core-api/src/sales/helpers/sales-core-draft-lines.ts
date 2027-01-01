import { InvoiceLineKind, LegalEntityCountry, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { AltteilContext } from '../../invoices/core-lines.js';
import type {
  ExistingDraftItemDiscountSource,
  InvoiceLineInput,
} from './invoice-line-items.helpers.js';
import { derivedCoreLines, salesAltteilLine } from './sales-core-lines.js';

/**
 * AUT-4908: every save of a sales invoice draft derives its core lines anew, from the part line as it is sent and
 * the answer stored on the order line it was billed from. Nothing is carried over from the last save, so a change
 * that is changed back gives the same lines again. What the request sends for a linked line is ignored.
 */

export type DraftOrderLine = {
  id: string;
  catalog_item_id: string | null;
  line_kind: InvoiceLineKind | null;
  core_charge_unit_net: Prisma.Decimal | null;
  core_charge_removed: boolean;
  deposit_unit_net: Prisma.Decimal | null;
  returned_core_quantity: Prisma.Decimal | null;
  catalog_item: {
    is_starter_battery: boolean;
    retail_price: Prisma.Decimal;
  } | null;
};

type PricedLine = InvoiceLineInput & {
  storedLine?: ExistingDraftItemDiscountSource | null;
};

/**
 * The sent lines without the linked ones, and the stored lines a sent line may continue. A client that names no
 * ids (a page loaded before this change) sends linked lines back as free text; those are known by their text.
 */
export function ownDraftLines<
  I extends { id?: string; catalogItemId?: string; description: string },
  S extends ExistingDraftItemDiscountSource,
>(items: readonly I[], stored: readonly S[]) {
  const linked = new Set(
    stored.flatMap((line) => (line.linked_line_id ? [line.id] : [])),
  );
  const linkedTexts = new Set(
    items.some((item) => item.id)
      ? []
      : stored.flatMap((line) =>
          line.linked_line_id ? [line.description] : [],
        ),
  );
  return {
    sent: items.filter((item) =>
      item.id
        ? !linked.has(item.id)
        : !!item.catalogItemId || !linkedTexts.has(item.description),
    ),
    matchable: stored.filter((line) => !line.linked_line_id),
  };
}

/** The order line a stored draft line was billed from, also after the line got another article. */
function storedLink(
  item: PricedLine,
  stored: readonly ExistingDraftItemDiscountSource[],
): string | null {
  const byId = item.id ? stored.find((line) => line.id === item.id) : undefined;
  return (byId ?? item.storedLine)?.sales_order_item_id ?? null;
}

/**
 * Which order line answers for which draft line: the stored link while the article is the same, else the first
 * order line of the article that no draft line claims (a line removed and added again, or swapped back).
 */
function assignOrderLines(
  items: readonly PricedLine[],
  links: ReadonlyArray<string | null>,
  orderLines: readonly DraftOrderLine[],
): Array<DraftOrderLine | undefined> {
  const free = new Map(orderLines.map((line) => [line.id, line]));
  const claim = (line: DraftOrderLine | undefined, item: PricedLine) => {
    if (!line || line.catalog_item_id !== item.catalogItemId) return undefined;
    free.delete(line.id);
    return line;
  };
  const linked = items.map((item, index) =>
    claim(free.get(links[index] ?? ''), item),
  );
  return items.map((item, index) => {
    if (linked[index] || !item.catalogItemId) return linked[index];
    const open = [...free.values()].find(
      (line) => line.catalog_item_id === item.catalogItemId,
    );
    return claim(open, item);
  });
}

/** The linked lines of one part: the old-part VAT first, as on the draft made from the order. */
function linkedValues(
  part: PricedLine,
  source: DraftOrderLine,
  context: AltteilContext,
) {
  const values = {
    ...source,
    quantity: new Prisma.Decimal(part.quantity),
    unit_price: new Prisma.Decimal(part.unitPrice),
    tax_rate: new Prisma.Decimal(part.taxRate),
  };
  const vat = salesAltteilLine(values, context);
  return [
    ...(vat
      ? [
          {
            kind: vat.line_kind,
            description: vat.description,
            quantity: vat.quantity,
            unitPrice: vat.unit_price,
            taxRate: vat.tax_rate,
            coreValueNet: vat.core_value_net,
          },
        ]
      : []),
    ...derivedCoreLines(values, context.country).map((line) => ({
      ...line,
      coreValueNet: null,
    })),
  ];
}

/** A line that was not there before takes the revenue group the draft made from the order gives it. */
function newLineSource(
  kind: InvoiceLineKind,
  part: PricedLine,
): ExistingDraftItemDiscountSource | null {
  if (kind !== InvoiceLineKind.ALTTEIL_VAT || !part.storedLine) return null;
  const { revenue_group_id, revenue_group_name } = part.storedLine;
  return { revenue_group_id, revenue_group_name };
}

export function deriveDraftCoreLines(
  items: readonly PricedLine[],
  stored: readonly ExistingDraftItemDiscountSource[],
  orderLines: readonly DraftOrderLine[],
  context: AltteilContext,
): PricedLine[] {
  const links = items.map((item) => storedLink(item, stored));
  const sources = assignOrderLines(items, links, orderLines);
  return items.flatMap((part, index) => {
    const source = sources[index];
    const partId = part.storedLine?.id ?? randomUUID();
    const billed = {
      ...part,
      core: {
        id: partId,
        line_kind: source?.line_kind ?? null,
        sales_order_item_id: source?.id ?? links[index],
      },
    };
    if (!source) return [billed];
    const children = linkedValues(part, source, context).map((line) => {
      const before = stored.find(
        (child) =>
          child.linked_line_id === partId && child.line_kind === line.kind,
      );
      return {
        storedLine: before ?? newLineSource(line.kind, part),
        description: line.description,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        taxRate: line.taxRate,
        // A linked line is not discounted, whatever the stored one says.
        lineDiscountType: null,
        lineDiscountValue: null,
        core: {
          id: before?.id ?? randomUUID(),
          line_kind: line.kind,
          linked_line_id: partId,
          core_value_net: line.coreValueNet,
        },
      };
    });
    return [billed, ...children];
  });
}

/** Reads the answers of the order behind the draft; a draft without core lines is saved as before. */
export async function withDraftCoreLines(
  tx: Prisma.TransactionClient,
  tenantId: string,
  items: PricedLine[],
  draft: {
    sales_order_id: string | null;
    site_id: string | null;
    items: readonly ExistingDraftItemDiscountSource[];
  },
  payer: { customerId: string; country: LegalEntityCountry | null },
): Promise<PricedLine[]> {
  if (!draft.sales_order_id) return items;
  const orderLines = await tx.salesOrderItem.findMany({
    where: {
      tenant_id: tenantId,
      sales_order_id: draft.sales_order_id,
      sales_order: { site_id: draft.site_id ?? undefined },
      linked_line_id: null,
    },
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    include: {
      catalog_item: {
        select: { is_starter_battery: true, retail_price: true },
      },
    },
  });
  const hasCore = orderLines.some(
    (line) => line.line_kind || line.catalog_item?.is_starter_battery,
  );
  if (!hasCore) return items;
  const customer = await tx.customer.findFirst({
    where: { id: payer.customerId, tenant_id: tenantId },
    select: { vat_flat_rate_farmer: true },
  });
  return deriveDraftCoreLines(items, draft.items, orderLines, {
    country: payer.country ?? LegalEntityCountry.AT,
    flatRateFarmer: customer?.vat_flat_rate_farmer === true,
  });
}
