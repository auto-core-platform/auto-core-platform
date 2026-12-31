import type { Prisma } from '@prisma/client';
import { lockFinanceSettingsAndLoadLockDate } from '../../finance/fiscal-lock.helpers.js';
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
): Promise<ResolvedInvoiceOwnership & { lockDate: Date | null }> {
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
  const lockDate = await lockFinanceSettingsAndLoadLockDate(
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
  return { ...initial, lockDate };
}

/** The delivery of an order, locked after the order row (see `lockDeliveryOrder`). */
export async function lockSalesDelivery(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  orderId: string,
): Promise<void> {
  // eslint-disable-next-line no-restricted-syntax -- tenant and site scoped row lock: deliveries come after sales orders in the lock order.
  await tx.$queryRaw`
    SELECT id
    FROM sales_deliveries
    WHERE tenant_id = ${tenantId}
      AND site_id = ${siteId}
      AND sales_order_id = ${orderId}
    ORDER BY id
    FOR UPDATE
  `;
}
