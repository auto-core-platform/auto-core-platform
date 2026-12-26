import {
  CostBearer,
  InvoiceLineKind,
  LegalEntityCountry,
  Prisma,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import {
  ALTTEIL_TAX_RATE_DE,
  CORE_CHARGE_DESCRIPTION,
  DEPOSIT_LINE_KINDS,
} from '../invoices/core-lines.js';
import { resolveInvoiceTaxCountry } from '../sales/helpers/invoice-item-validation.helpers.js';

/** The part line a core line hangs on, as far as the new line copies it. */
export type CoreParentLine = {
  id: string;
  workshop_task_id: string;
  item_no: string;
  quantity: Prisma.Decimal;
  tax_rate: Prisma.Decimal | null;
  tax_reason: string | null;
  cost_bearer: CostBearer | null;
  customer_share_pct?: Prisma.Decimal | null;
};

/** A linked line always takes the VAT rate and code of its part line, never a VAT-free one of its own. */
export function linkedLineData(
  tenantId: string,
  parent: CoreParentLine,
  line: {
    kind: InvoiceLineKind;
    description: string;
    quantity: Prisma.Decimal;
    unitPrice: Prisma.Decimal;
    taxRate?: Prisma.Decimal;
  },
): Prisma.WorkshopTaskLineItemUncheckedCreateInput {
  return {
    tenant_id: tenantId,
    workshop_task_id: parent.workshop_task_id,
    type: WorkshopLineItemType.FEE,
    line_kind: line.kind,
    linked_line_id: parent.id,
    item_no: parent.item_no,
    description: line.description,
    quantity: line.quantity,
    unit_price: line.unitPrice,
    tax_rate: line.taxRate ?? parent.tax_rate,
    tax_reason: line.taxRate ? null : parent.tax_reason,
    cost_bearer: parent.cost_bearer,
    customer_share_pct: parent.customer_share_pct ?? null,
  };
}

export type CorePartMaster = {
  is_exchange_part: boolean;
  core_charge_net: Prisma.Decimal | null;
};

/**
 * What is proposed for a new exchange part: its core charge. A battery deposit is never added on its own: it
 * is due only when no old battery comes back, so the user adds it then.
 */
export function proposedCoreLine(
  country: LegalEntityCountry,
  parent: CoreParentLine,
  part: CorePartMaster,
) {
  if (!part.is_exchange_part || !part.core_charge_net?.gt(0)) return null;
  return {
    kind: InvoiceLineKind.CORE_CHARGE,
    description: CORE_CHARGE_DESCRIPTION[country],
    quantity: parent.quantity,
    unitPrice: part.core_charge_net,
  };
}

/**
 * Marks newly linked exchange parts and adds their core charge line. Every path that puts a catalog part on an
 * order calls this; a line that already has a kind is left alone. The user removes the deposit line when the
 * old part is handed over at once.
 */
export async function proposeCoreLines(
  tx: Prisma.TransactionClient,
  params: { tenantId: string; lineIds: readonly string[] },
): Promise<void> {
  const { tenantId, lineIds } = params;
  if (lineIds.length === 0) return;
  const lines = await tx.workshopTaskLineItem.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: [...lineIds] },
      type: WorkshopLineItemType.PART,
      line_kind: null,
      catalog_item: { is_exchange_part: true },
    },
    include: {
      catalog_item: {
        select: { is_exchange_part: true, core_charge_net: true },
      },
      workshop_task: {
        select: { workshop_order: { select: { site_id: true } } },
      },
    },
  });
  if (!lines || lines.length === 0) return;
  const siteId = lines[0].workshop_task.workshop_order.site_id;
  const country =
    (await resolveInvoiceTaxCountry(tx, tenantId, { site_id: siteId })) ??
    LegalEntityCountry.AT;
  for (const line of lines) {
    await tx.workshopTaskLineItem.updateMany({
      where: { id: line.id, tenant_id: tenantId },
      data: { line_kind: InvoiceLineKind.PART_EXCHANGE },
    });
    const proposal = proposedCoreLine(country, line, line.catalog_item!);
    if (proposal) {
      await tx.workshopTaskLineItem.create({
        data: linkedLineData(tenantId, line, proposal),
      });
    }
  }
}

/**
 * Keeps linked lines on the quantity, VAT, payer, goodwill share and cancelled state of their part. Readers of
 * order lines check the state on the line itself, so every path that cancels or revives a part calls this.
 */
export async function syncLinkedCoreLines(
  tx: Prisma.TransactionClient,
  tenantId: string,
  taskId: string,
): Promise<void> {
  const linked = await tx.workshopTaskLineItem.findMany({
    where: {
      tenant_id: tenantId,
      workshop_task_id: taskId,
      linked_line_id: { not: null },
    },
    include: { linked_line: true },
  });
  for (const line of linked) {
    const parent = line.linked_line;
    if (!parent) continue;
    const cancelled =
      parent.part_execution_status ===
      WorkshopPartLineExecutionStatus.CANCELLED;
    // A part cancelled down to 0 keeps its deposit's quantity, so reviving the part finds a billable line.
    const mirrorsQuantity =
      line.line_kind !== null &&
      DEPOSIT_LINE_KINDS.has(line.line_kind) &&
      parent.quantity.gt(0);
    // The DE battery deposit is 19 % by rule; the other linked lines follow the part.
    const followsTax = !(
      line.line_kind === InvoiceLineKind.BATTERY_DEPOSIT &&
      line.tax_rate?.equals(ALTTEIL_TAX_RATE_DE)
    );
    await tx.workshopTaskLineItem.updateMany({
      where: { id: line.id, tenant_id: tenantId },
      data: {
        cost_bearer: parent.cost_bearer,
        customer_share_pct: parent.customer_share_pct,
        part_execution_status: cancelled
          ? WorkshopPartLineExecutionStatus.CANCELLED
          : null,
        ...(mirrorsQuantity ? { quantity: parent.quantity } : {}),
        ...(followsTax
          ? { tax_rate: parent.tax_rate, tax_reason: parent.tax_reason }
          : {}),
      },
    });
  }
}

/**
 * A removed part takes its core lines with it (database cascade). A client that still sends such a line must
 * not run into an update of a row that is gone.
 */
export function withoutOrphanedCoreLines<T extends { id?: string }>(
  existing: ReadonlyArray<{ id: string; linked_line_id?: string | null }>,
  submittedIds: readonly string[],
  items: readonly T[],
): T[] {
  const kept = new Set(submittedIds);
  const orphaned = new Set(
    existing
      .filter((line) => line.linked_line_id && !kept.has(line.linked_line_id))
      .map((line) => line.id),
  );
  return items.filter((item) => !item.id || !orphaned.has(item.id));
}

/** A cancelled part takes its core lines with it: they are not billed. */
export function withoutLinesOfCancelledParts<
  L extends {
    id: string;
    linked_line_id?: string | null;
    part_execution_status?: WorkshopPartLineExecutionStatus | null;
  },
>(lines: readonly L[]): L[] {
  const cancelled = new Set(
    lines
      .filter(
        (line) =>
          line.part_execution_status ===
          WorkshopPartLineExecutionStatus.CANCELLED,
      )
      .map((line) => line.id),
  );
  return lines.filter(
    (line) => !line.linked_line_id || !cancelled.has(line.linked_line_id),
  );
}

/** Core line fields of an order line response; absent on ordinary lines. */
export function coreLineResponseFields(line: {
  line_kind?: InvoiceLineKind | null;
  linked_line_id?: string | null;
  core_value_net?: Prisma.Decimal | null;
  catalog_item?: { is_starter_battery?: boolean } | null;
}) {
  return {
    ...(line.catalog_item?.is_starter_battery ? { starterBattery: true } : {}),
    ...(line.line_kind ? { lineKind: line.line_kind } : {}),
    ...(line.linked_line_id ? { linkedLineId: line.linked_line_id } : {}),
    ...(line.core_value_net != null
      ? { coreValueNet: Number(line.core_value_net) }
      : {}),
  };
}

type CoreSettingsSource = {
  site?: {
    legal_entity: {
      country_iso: LegalEntityCountry;
      at_core_value_taxation?: boolean;
    } | null;
  } | null;
  customer?: { vat_flat_rate_farmer?: boolean } | null;
  bill_to_customer?: { vat_flat_rate_farmer?: boolean } | null;
};

/** What the line editor may offer: by the legal entity of the order's site and the payer. */
export function orderCoreLineFields({
  site,
  customer,
  bill_to_customer: billTo,
}: CoreSettingsSource) {
  const entity = site?.legal_entity;
  if (!entity) return {};
  return {
    coreLineSettings: {
      country: entity.country_iso,
      coreValueAt: entity.at_core_value_taxation === true,
      flatRateFarmer: (billTo ?? customer)?.vat_flat_rate_farmer === true,
    },
  };
}
