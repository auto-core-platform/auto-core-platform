import { BadRequestException, ConflictException } from '@nestjs/common';
import { CostBearer, type Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { CreateDraftInvoiceDto } from './dto/create-draft-invoice.dto.js';
import {
  assertOrderInvoiceable,
  buildDraftInvoiceLineItem,
  buildDraftInvoiceLinesFromOrder,
  calculateInvoiceTotals,
  loadAndLockWorkshopOrderForInvoice,
  persistDraftInvoice,
  sortedBillableLinesOfTask,
  sortTasksForInvoice,
  type WorkshopOrderForDraftInvoice,
} from './invoice-creation.helpers.js';
import {
  applyPayerLaborRate,
  buildInternalSettlementSummary,
  effectiveLineCostBearer,
  resolveCostBearerPayer,
  splitLinesByCostBearer,
  type InternalSettlementSummary,
} from './invoice-split.helpers.js';
import {
  loadShopSuppliesSettings,
  withShopSupplies,
  type ShopSuppliesSettings,
} from './shop-supplies.helpers.js';

type DraftInvoice = Awaited<ReturnType<typeof persistDraftInvoice>>;

export type SplitDraftInvoicesResult = NonNullable<DraftInvoice> & {
  invoices: NonNullable<DraftInvoice>[];
  internal_settlement: InternalSettlementSummary | null;
};

function groupKey(bearer: CostBearer, customerId: string): string {
  return `${bearer}:${customerId}`;
}

/**
 * AUT-640: one draft invoice per (cost bearer, payer). INTERNAL lines get no invoice, only a
 * settlement summary. Groups that already have an active invoice are not created twice.
 */
export async function createSplitDraftInvoices(
  tx: Prisma.TransactionClient,
  params: {
    order: WorkshopOrderForDraftInvoice;
    tenantId: string;
    orderSiteId: string;
    shopSupplies: ShopSuppliesSettings | null;
  },
): Promise<SplitDraftInvoicesResult> {
  const { order, tenantId, orderSiteId, shopSupplies } = params;
  const taggedLines = sortTasksForInvoice(order.tasks ?? []).flatMap((task) =>
    sortedBillableLinesOfTask(task).map((line) => ({
      ...line,
      cost_bearer: effectiveLineCostBearer(task, line),
      _warrantyClaimId: task.warranty_claim_id ?? null,
    })),
  );
  if (taggedLines.length === 0) {
    throw new BadRequestException(
      'Cannot create invoice because no billable workshop lines exist on tasks',
    );
  }
  const { groups, internalLines } = splitLinesByCostBearer(
    withShopSupplies(taggedLines, shopSupplies),
  );
  if (groups.length === 0) {
    throw new BadRequestException(
      'Workshop order has only internal work: no invoice is created',
    );
  }

  // A cancelled invoice keeps its group: it is corrected by a credit note, never recycled.
  const existing = new Set(
    (order.invoices ?? []).map((invoice) =>
      groupKey(invoice.cost_bearer, invoice.customer_id),
    ),
  );
  const customerPayerId = order.bill_to_customer_id ?? order.customer_id;
  const brandId = order.vehicle?.make_brand_id ?? null;

  const created: NonNullable<DraftInvoice>[] = [];
  for (const group of groups) {
    const payer =
      group.costBearer === CostBearer.CUSTOMER
        ? { payerCustomerId: customerPayerId!, laborHourlyRate: null }
        : await resolveCostBearerPayer(tx, tenantId, group.costBearer, brandId);
    if (existing.has(groupKey(group.costBearer, payer.payerCustomerId))) {
      continue;
    }
    const lines = applyPayerLaborRate(group.lines, payer.laborHourlyRate);
    const invoice = await persistDraftInvoice(tx, {
      order,
      itemsData: lines.map((line, index) =>
        buildDraftInvoiceLineItem(line, index, tenantId),
      ),
      totals: calculateInvoiceTotals(lines),
      tenantId,
      orderSiteId,
      split: {
        costBearer: group.costBearer,
        payerCustomerId: payer.payerCustomerId,
        warrantyClaimId: group.warrantyClaimId,
      },
    });
    if (invoice) created.push(invoice);
  }
  if (created.length === 0) {
    throw new ConflictException('Workshop order is already invoiced');
  }
  return {
    ...created[0],
    invoices: created,
    internal_settlement: buildInternalSettlementSummary(internalLines),
  };
}

export async function isSplitInvoicingEnabled(
  tx: Prisma.TransactionClient,
  tenantId: string,
): Promise<boolean> {
  const settings = await tx.financeSettings.findFirst({
    where: { tenant_id: tenantId },
    select: { split_invoicing_enabled: true },
  });
  return settings?.split_invoicing_enabled === true;
}

export async function executeCreateDraftInvoice(
  prisma: PrismaService | Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  dto: CreateDraftInvoiceDto | { workshopOrderId: string },
) {
  const runner = async (tx: Prisma.TransactionClient) => {
    const order = await loadAndLockWorkshopOrderForInvoice(
      tx,
      tenantId,
      siteId,
      dto.workshopOrderId,
    );
    const splitInvoicing = await isSplitInvoicingEnabled(tx, tenantId);
    const orderSiteId = assertOrderInvoiceable(order, { splitInvoicing });
    const shopSupplies = await loadShopSuppliesSettings(
      tx,
      tenantId,
      orderSiteId,
    );
    if (splitInvoicing) {
      return createSplitDraftInvoices(tx, {
        order,
        tenantId,
        orderSiteId,
        shopSupplies,
      });
    }
    const { itemsData, totals } = buildDraftInvoiceLinesFromOrder(
      order,
      tenantId,
      shopSupplies,
    );
    return persistDraftInvoice(tx, {
      order,
      itemsData,
      totals,
      tenantId,
      orderSiteId,
    });
  };

  if ('$transaction' in prisma && typeof prisma.$transaction === 'function') {
    return prisma.$transaction((tx) => runner(tx));
  }
  return runner(prisma);
}
