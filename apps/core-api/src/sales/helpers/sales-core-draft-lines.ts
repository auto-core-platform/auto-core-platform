import { InvoiceLineKind, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type {
  ExistingDraftItemDiscountSource,
  InvoiceLineInput,
} from './invoice-line-items.helpers.js';
import { salesAltteilLine } from './sales-core-lines.js';

/**
 * AUT-4908: saving a sales invoice draft keeps its core lines. A linked line (core charge, battery deposit, Altteil
 * VAT) belongs to the server: what the request sends for it is ignored, it follows the quantity of its part and
 * leaves with it.
 */

type PricedLine = InvoiceLineInput & {
  storedLine?: ExistingDraftItemDiscountSource | null;
};

type CatalogPrices = (
  catalogItemIds: string[],
) => Promise<ReadonlyMap<string, Prisma.Decimal>>;

type LinkedContext = {
  part: PricedLine;
  parentId: string;
  retailPrice: Prisma.Decimal | undefined;
};

function storedBase(child: ExistingDraftItemDiscountSource) {
  return {
    storedLine: child,
    description: child.description ?? '',
    unitPrice: child.unit_price ?? 0,
    taxRate: child.tax_rate ?? 0,
  };
}

/** A deposit can be for fewer units than the part (old batteries came back); it moves by the same number. */
function followingLine(
  child: ExistingDraftItemDiscountSource,
  { part, parentId }: LinkedContext,
): PricedLine | null {
  const quantity = new Prisma.Decimal(part.quantity);
  const next = child.quantity!.add(
    quantity.sub(part.storedLine?.quantity ?? quantity),
  );
  if (!next.gt(0)) return null;
  return {
    ...storedBase(child),
    quantity: next,
    core: { line_kind: child.line_kind, linked_line_id: parentId },
  };
}

function isSamePart(part: PricedLine): boolean {
  const before = part.storedLine;
  return (
    before?.quantity?.equals(new Prisma.Decimal(part.quantity)) === true &&
    before.tax_rate?.equals(part.taxRate) === true
  );
}

/** The VAT on the old part follows quantity and rate of the part; untouched it keeps its stored value. */
function altteilVatLine(
  child: ExistingDraftItemDiscountSource,
  { part, parentId, retailPrice }: LinkedContext,
): PricedLine | null {
  const core = { line_kind: child.line_kind, linked_line_id: parentId };
  if (isSamePart(part)) {
    return {
      ...storedBase(child),
      quantity: child.quantity!,
      core: { ...core, core_value_net: child.core_value_net },
    };
  }
  const vat = salesAltteilLine(
    {
      id: parentId,
      line_kind: InvoiceLineKind.PART_EXCHANGE,
      quantity: new Prisma.Decimal(part.quantity),
      unit_price: new Prisma.Decimal(part.unitPrice),
      tax_rate: new Prisma.Decimal(part.taxRate),
      catalog_item: retailPrice ? { retail_price: retailPrice } : null,
    },
    { country: 'DE', flatRateFarmer: false },
  );
  if (!vat) return null;
  return {
    storedLine: child,
    description: vat.description,
    quantity: vat.quantity,
    unitPrice: vat.unit_price,
    taxRate: vat.tax_rate,
    core: { ...core, core_value_net: vat.core_value_net },
  };
}

function linkedLine(
  child: ExistingDraftItemDiscountSource,
  context: LinkedContext,
): PricedLine | null {
  return child.line_kind === InvoiceLineKind.ALTTEIL_VAT
    ? altteilVatLine(child, context)
    : followingLine(child, context);
}

export async function withStoredCoreLines(
  items: PricedLine[],
  stored: readonly ExistingDraftItemDiscountSource[],
  catalogPrices: CatalogPrices,
): Promise<PricedLine[]> {
  const derived = stored.filter((line) => line.linked_line_id != null);
  if (!derived.length && !stored.some((line) => line.line_kind)) return items;
  const sent = items.filter((item) => item.storedLine?.linked_line_id == null);
  const prices = await catalogPrices(
    sent.flatMap((item) => item.catalogItemId ?? []),
  );
  return sent.flatMap((part) => {
    const match = part.storedLine;
    const children = derived.filter(
      (line) => line.linked_line_id === match?.id,
    );
    if (!match || (!children.length && !match.line_kind)) return [part];
    const id = randomUUID();
    return [
      { ...part, core: { id, line_kind: match.line_kind } },
      ...children.flatMap(
        (child) =>
          linkedLine(child, {
            part,
            parentId: id,
            retailPrice: prices.get(part.catalogItemId ?? ''),
          }) ?? [],
      ),
    ];
  });
}
