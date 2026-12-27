import { Inject, Injectable, Optional } from '@nestjs/common';
import { Prisma, TransactionType } from '@prisma/client';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { callerHoldsPermission } from '../permissions/customer-read-access.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { InventoryCostSummaryDto } from './dto/inventory-cost-summary.dto.js';

/** Returns of credited goods are receipts too; this many newest receipts are searched for a real purchase. */
const RECEIPT_CANDIDATES = 25;

/** Read-only purchase figures of one article for the legal entity of the active site. */
@Injectable()
export class InventoryCostSummaryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    @Optional()
    @Inject(PermissionResolver)
    private readonly permissionResolver?: PermissionResolver,
  ) {}

  /**
   * The figures for a caller with `vehicle_stock.cost.read` ("Einkaufspreis und Marge ansehen"), else undefined.
   * The caller has already checked that the item belongs to the tenant.
   */
  async findForCaller(
    itemId: string,
  ): Promise<InventoryCostSummaryDto | undefined> {
    const allowed = await callerHoldsPermission(
      this.tenantContext,
      this.permissionResolver,
      'vehicle_stock.cost.read',
    );
    if (!allowed) return undefined;
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const site = await this.prisma.site.findFirst({
      where: { id: siteId, tenant_id: tenantId },
      select: { legal_entity_id: true },
    });
    const legalEntityId = site?.legal_entity_id;
    if (!legalEntityId) {
      return toSummary(null, null);
    }
    const [valuation, lastPurchase] = await Promise.all([
      this.prisma.inventoryValuation.findFirst({
        where: {
          tenant_id: tenantId,
          legal_entity_id: legalEntityId,
          catalog_item_id: itemId,
        },
        select: { average_unit_cost: true, valued_quantity: true },
      }),
      this.findLastPurchase(tenantId, legalEntityId, itemId),
    ]);
    return toSummary(valuation, lastPurchase);
  }

  /**
   * Newest receipt of the legal entity with an entered price that is neither reversed nor a credit-note return.
   * A receipt booked without a price carries the average or last price and `value_source`.
   */
  private async findLastPurchase(
    tenantId: string,
    legalEntityId: string,
    itemId: string,
  ) {
    const sites = await this.prisma.site.findMany({
      where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
      select: { id: true },
    });
    const receipts = await this.prisma.inventoryTransaction.findMany({
      where: {
        tenant_id: tenantId,
        item_id: itemId,
        site_id: { in: sites.map((s) => s.id) },
        type: TransactionType.PURCHASE_RECEIPT,
        quantity: { gt: 0 },
        cost_basis: { not: null },
        value_source: null,
        reversal_of_transaction_id: null,
        reversed_by: { none: {} },
      },
      orderBy: [{ createdAt: 'desc' }, { seq: 'desc' }],
      take: RECEIPT_CANDIDATES,
      select: { cost_basis: true, createdAt: true, reference_id: true },
    });
    const references = receipts.flatMap((r) => r.reference_id ?? []);
    if (references.length === 0) return receipts[0] ?? null;
    const creditNotes = await this.prisma.creditNote.findMany({
      where: { tenant_id: tenantId, credit_number: { in: references } },
      select: { credit_number: true },
    });
    const returns = new Set(creditNotes.map((c) => c.credit_number));
    return receipts.find((r) => !returns.has(r.reference_id ?? '')) ?? null;
  }
}

function toSummary(
  valuation: {
    average_unit_cost: Prisma.Decimal | null;
    valued_quantity: Prisma.Decimal;
  } | null,
  lastPurchase: {
    cost_basis: Prisma.Decimal | null;
    createdAt: Date;
  } | null,
): InventoryCostSummaryDto {
  const quantity = valuation?.valued_quantity ?? new Prisma.Decimal(0);
  const average = valuation?.average_unit_cost ?? null;
  return {
    average_unit_cost: average?.toFixed(4) ?? null,
    valued_quantity: quantity.toFixed(3),
    stock_value: average?.mul(quantity).toFixed(2) ?? null,
    last_purchase:
      lastPurchase?.cost_basis != null
        ? {
            unit_cost: lastPurchase.cost_basis.toFixed(4),
            booked_at: lastPurchase.createdAt.toISOString(),
          }
        : null,
  };
}
