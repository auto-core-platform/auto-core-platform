import {
  CostBearer,
  InvoiceStatus,
  Prisma,
  WarrantyClaimStatus,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { billedLineFilter } from './invoice-billing-rounds.helpers.js';
import type { WorkshopOrderForDraftInvoice } from './invoice-creation.helpers.js';
import { effectiveLineCostBearer } from './invoice-split.helpers.js';
import { PAID_BY_THIRD_PARTY } from './payer/third-party-payer.js';

type OrderTasks = {
  tasks?: Array<{
    cost_bearer?: CostBearer | null;
    line_items?: Array<{ id: string; cost_bearer?: CostBearer | null }>;
  }>;
};

/**
 * AUT-4656: order line to warranty claim, taken from the claim lines. A line is in at most one open claim;
 * after that claim was closed the newest one counts.
 */
export async function loadLineClaims(
  tx: Prisma.TransactionClient,
  tenantId: string,
  lineIds: string[],
): Promise<Map<string, string>> {
  if (lineIds.length === 0) return new Map();
  const rows = await tx.warrantyClaimLine.findMany({
    where: {
      tenant_id: tenantId,
      workshop_task_line_item_id: { in: lineIds },
    },
    select: {
      workshop_task_line_item_id: true,
      warranty_claim_id: true,
      warranty_claim: { select: { status: true } },
    },
    orderBy: { warranty_claim: { createdAt: 'asc' } },
  });
  const isOpen = (row: (typeof rows)[number]) =>
    row.warranty_claim.status !== WarrantyClaimStatus.CLOSED;
  // Later entries win: closed claims oldest first, then the open one.
  const ranked = [...rows].sort(
    (a, b) => Number(isOpen(a)) - Number(isOpen(b)),
  );
  return new Map(
    ranked.map((row) => [
      row.workshop_task_line_item_id,
      row.warranty_claim_id,
    ]),
  );
}

/** AUT-4656: warranty lines that are still to be invoiced and are in no claim. */
export async function countWarrantyLinesWithoutClaim(
  tx: Prisma.TransactionClient,
  tenantId: string,
  order: WorkshopOrderForDraftInvoice,
): Promise<number> {
  const isIssued = billedLineFilter({
    ...order,
    invoices: order.invoices.filter(
      (invoice) => invoice.status !== InvoiceStatus.DRAFT,
    ),
  });
  const open = order.tasks.flatMap((task) =>
    task.line_items
      .filter(
        (line) =>
          line.part_execution_status !==
            WorkshopPartLineExecutionStatus.CANCELLED &&
          effectiveLineCostBearer(task, line) === CostBearer.WARRANTY &&
          !isIssued(line.id),
      )
      .map((line) => line.id),
  );
  const claims = await loadLineClaims(tx, tenantId, open);
  return open.filter((id) => !claims.has(id)).length;
}

/** AUT-4656: the brand's setting "one invoice per claim"; without it one invoice per payer. */
export async function loadInvoicePerClaim(
  tx: Prisma.TransactionClient,
  tenantId: string,
  brandId: number | null | undefined,
): Promise<boolean> {
  if (brandId == null) return false;
  const setting = await tx.warrantyBrandSetting.findFirst({
    where: { tenant_id: tenantId, brand_id: brandId },
    select: { config: true },
  });
  const config = setting?.config as { invoicePerClaim?: boolean } | undefined;
  return config?.invoicePerClaim === true;
}

/**
 * The claims of the lines of one invoice. A warranty or goodwill invoice links all its lines. The customer's
 * invoice of a split links none; the single invoice without split links its warranty and goodwill lines.
 */
export async function claimsOfInvoiceLines(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    costBearer: CostBearer | null | undefined;
    splitInvoicing: boolean;
    order: OrderTasks;
    lineIds: Array<string | null | undefined>;
  },
): Promise<Map<string, string>> {
  const { tenantId, costBearer, splitInvoicing, order } = params;
  const lineIds = params.lineIds.filter((id): id is string => !!id);
  if (costBearer && costBearer !== CostBearer.CUSTOMER) {
    return loadLineClaims(tx, tenantId, lineIds);
  }
  if (splitInvoicing) return new Map();
  const paidElsewhere = new Set(
    (order.tasks ?? []).flatMap((task) =>
      (task.line_items ?? [])
        .filter((line) =>
          PAID_BY_THIRD_PARTY.includes(effectiveLineCostBearer(task, line)),
        )
        .map((line) => line.id),
    ),
  );
  return loadLineClaims(
    tx,
    tenantId,
    lineIds.filter((id) => paidElsewhere.has(id)),
  );
}

/** The invoice itself names a claim only when all linked lines share it. */
function onlyClaim(claimIds: Array<string | null>): string | null {
  const distinct = [...new Set(claimIds.filter((id) => id !== null))];
  return distinct.length === 1 ? distinct[0] : null;
}

/** Puts the claim of each order line on its invoice line. */
export function withClaimLinks(
  items: Prisma.InvoiceItemUncheckedCreateWithoutInvoiceInput[],
  claims: Map<string, string>,
) {
  if (claims.size === 0) return { items, warrantyClaimId: null };
  const linked = items.map((item) => ({
    ...item,
    warranty_claim_id:
      claims.get(item.workshop_task_line_item_id ?? '') ?? null,
  }));
  return {
    items: linked,
    warrantyClaimId: onlyClaim(linked.map((item) => item.warranty_claim_id)),
  };
}

/** A claim can be created or changed after the draft: the links are taken again before it is issued. */
export async function refreshDraftClaimLinks(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoice: {
    id: string;
    cost_bearer?: CostBearer | null;
    warranty_claim_id?: string | null;
    items: Array<{
      id: string;
      workshop_task_line_item_id: string | null;
      warranty_claim_id?: string | null;
    }>;
  },
  order: OrderTasks,
  splitInvoicing: boolean,
): Promise<void> {
  const claims = await claimsOfInvoiceLines(tx, {
    tenantId,
    costBearer: invoice.cost_bearer,
    splitInvoicing,
    order,
    lineIds: invoice.items.map((item) => item.workshop_task_line_item_id),
  });
  const next = invoice.items.map((item) => ({
    item,
    claimId: claims.get(item.workshop_task_line_item_id ?? '') ?? null,
  }));
  for (const { item, claimId } of next) {
    if ((item.warranty_claim_id ?? null) === claimId) continue;
    // The caller freezes these rows on the snapshot right after.
    item.warranty_claim_id = claimId;
    await tx.invoiceItem.updateMany({
      where: { id: item.id, tenant_id: tenantId },
      data: { warranty_claim_id: claimId },
    });
  }
  const claimId = onlyClaim(next.map((entry) => entry.claimId));
  if ((invoice.warranty_claim_id ?? null) === claimId) return;
  invoice.warranty_claim_id = claimId;
  await tx.invoice.updateMany({
    where: { id: invoice.id, tenant_id: tenantId },
    data: { warranty_claim_id: claimId },
  });
}
