import type { Prisma } from '@prisma/client';
import type { PermissionId } from '../permissions/permission-catalogue.js';
import {
  expiredHoldWhere,
  UNRELEASED_HOLD,
} from '../purchase/purchase-invoice-hold.js';
import { openAmount } from '../purchase/purchase-invoice-payment.helpers.js';
import {
  purchaseLegalEntityWhere,
  resolveAuthorizedPurchaseScope,
} from '../purchase/purchase-legal-entity-scope.js';
import type { SiteContextService } from '../site/site-context.service.js';
import type { StaffTaskBillHoldDto } from './staff-task.dto.js';

type BillDb = Pick<Prisma.TransactionClient, 'purchaseInvoice' | 'site'>;

const LIST_SIZE = 50;

/**
 * AUT-4911: supplier bills whose "do not pay" mark ran out, for those who pay bills. Read from the bills; the line
 * goes away once the mark is removed or renewed, or the bill is paid or cancelled.
 */
export async function listExpiredBillHolds(
  db: BillDb,
  siteContext: SiteContextService,
  viewer: { tenantId: string; permissions: ReadonlySet<PermissionId> },
  now: Date,
): Promise<StaffTaskBillHoldDto[]> {
  if (!viewer.permissions.has('purchase.invoice.pay')) return [];
  const { authorizedLegalEntityIds } = await resolveAuthorizedPurchaseScope(
    db,
    siteContext,
    viewer.tenantId,
  );
  const rows = await db.purchaseInvoice.findMany({
    where: {
      tenant_id: viewer.tenantId,
      AND: [
        expiredHoldWhere(viewer.tenantId, now),
        purchaseLegalEntityWhere(authorizedLegalEntityIds),
      ],
    },
    select: {
      id: true,
      invoice_number: true,
      vendor_invoice_number: true,
      total_amount: true,
      vendor: { select: { name: true } },
      payments: {
        where: { cancelled_at: null },
        select: { amount: true, discount_amount: true },
      },
      holds: UNRELEASED_HOLD,
    },
    orderBy: [{ due_date: 'asc' }, { id: 'asc' }],
    take: LIST_SIZE,
  });
  return rows.map((row) => ({
    id: row.id,
    bill_number: row.invoice_number ?? row.vendor_invoice_number,
    vendor_name: row.vendor.name,
    open_amount: openAmount(row.total_amount, row.payments).toFixed(2),
    held_until: row.holds[0].hold_until!.toISOString().slice(0, 10),
  }));
}
