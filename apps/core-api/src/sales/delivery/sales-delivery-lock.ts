import type { Prisma } from '@prisma/client';
import {
  type FiscalLock,
  lockFinanceSettingsAndLoadFiscalLock,
} from '../../finance/fiscal-lock.helpers.js';
import {
  resolveInvoiceOwnershipFromSource,
  type ResolvedInvoiceOwnership,
} from '../../invoices/invoice-ownership.resolver.js';
import { assertOwnershipUnchanged } from '../../invoices/invoice-snapshot-v2.helpers.js';
import {
  lockLegalEntityAndAssertActive,
  lockSitesBeforeFinanceSettings,
} from '../../site/document-retarget.helpers.js';
import { lockSalesOrderRow } from '../helpers/sales-order-invoice.helpers.js';

/** Legal entity, site, finance settings, order: the lock order of ADR-0023, for handover and return. */
export async function lockDeliveryOrder(
  tx: Prisma.TransactionClient,
  request: { tenantId: string; orderId: string; authorizedSiteIds: string[] },
): Promise<ResolvedInvoiceOwnership & { lock: FiscalLock | null }> {
  const { tenantId, orderId, authorizedSiteIds } = request;
  const source = {
    sales_order_id: orderId,
    workshop_order_id: null,
    vehicle_sale_id: null,
  };
  const initial = await resolveInvoiceOwnershipFromSource(
    tx,
    tenantId,
    authorizedSiteIds,
    source,
  );
  await lockLegalEntityAndAssertActive(tx, tenantId, initial.legalEntityId);
  await lockSitesBeforeFinanceSettings(tx, tenantId, [initial.siteId]);
  const lock = await lockFinanceSettingsAndLoadFiscalLock(
    tx,
    tenantId,
    initial.legalEntityId,
  );
  await lockSalesOrderRow(tx, tenantId, authorizedSiteIds, orderId);
  assertOwnershipUnchanged(
    initial,
    await resolveInvoiceOwnershipFromSource(
      tx,
      tenantId,
      authorizedSiteIds,
      source,
    ),
  );
  return { ...initial, lock };
}

/**
 * The delivery of an order, locked after the order row (see `lockDeliveryOrder`). Writing the value it already has takes
 * the row lock without raw SQL.
 */
export async function lockSalesDelivery(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  orderId: string,
): Promise<void> {
  await tx.salesDelivery.updateMany({
    where: { tenant_id: tenantId, site_id: siteId, sales_order_id: orderId },
    data: { sales_order_id: orderId },
  });
}
