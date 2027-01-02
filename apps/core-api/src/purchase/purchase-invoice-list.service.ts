import { Injectable } from '@nestjs/common';
import { ScopeContextSnapshotService } from '../auth/scope-context/scope-context-snapshot.service.js';
import {
  cappedPurchaseInvoiceListCount,
  fetchKeysetListPage,
  listCursorSortUnsupportedException,
} from '../common/list-cursor/index.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  purchaseLegalEntityWhere,
  resolveAuthorizedPurchaseScope,
} from './purchase-legal-entity-scope.js';
import {
  ACTIVE_REVERSALS_INCLUDE,
  PURCHASE_INVOICE_LIST_LINES,
} from './purchase-invoice-payment.helpers.js';
import {
  toPurchaseInvoiceListRow,
  UNRELEASED_HOLD,
} from './purchase-invoice-hold.js';
import { assertValidPurchaseInvoiceDue } from './purchase-invoice-due.js';
import {
  PURCHASE_INVOICE_CURSOR_ENDPOINT,
  assertValidPurchaseInvoiceStatus,
  buildPurchaseInvoiceListWhere,
  purchaseInvoiceListFilterContext,
  resolvePurchaseInvoiceCursorLimit,
  resolvePurchaseInvoiceCursorSort,
  type PurchaseInvoiceCursorQuery,
  type PurchaseInvoiceListFilters,
} from './purchase-invoice-list-cursor.js';

/**
 * Cursor list and capped count of the incoming bill list (ADR-0035), both behind the Scope Context
 * (ADR-0038). The offset list stays in {@link PurchaseInvoiceService.findAll}.
 */
@Injectable()
export class PurchaseInvoiceListService {
  constructor(
    private readonly scopeContext: ScopeContextSnapshotService,
    private readonly siteContext: SiteContextService,
  ) {}

  findAllWithCursor(
    query: PurchaseInvoiceCursorQuery,
    scopeContextHeader: string | undefined,
  ) {
    return this.scopeContext.read(
      scopeContextHeader,
      { id: 'PurchaseInvoiceController.findAll' },
      async ({ tx, tenantId, siteId, scopeContextDigest }) => {
        assertValidPurchaseInvoiceStatus(query.status);
        assertValidPurchaseInvoiceDue(query.due);
        const { field, direction, config } = resolvePurchaseInvoiceCursorSort(
          query.sortField,
          query.sortDirection,
        );
        // "Pay this week" orders by the next pay date, which no keyset can express: offset pages only.
        if (query.due === 'pay_week' && field === 'due_date') {
          throw listCursorSortUnsupportedException();
        }
        const { authorizedLegalEntityIds } =
          await resolveAuthorizedPurchaseScope(tx, this.siteContext, tenantId);
        const legalEntityScope = purchaseLegalEntityWhere(
          authorizedLegalEntityIds,
        );
        const baseWhere = {
          AND: [
            buildPurchaseInvoiceListWhere(tenantId, query),
            legalEntityScope,
          ],
        };
        return fetchKeysetListPage(
          {
            endpoint: PURCHASE_INVOICE_CURSOR_ENDPOINT,
            tenantId,
            siteId,
            scopeContextDigest,
            filterHashInput: purchaseInvoiceListFilterContext(query),
            sortField: field,
            sortDirection: direction,
            sortConfig: config,
            cursor: query.cursor,
            limit: resolvePurchaseInvoiceCursorLimit(query.limit),
            baseWhere,
          },
          {
            findMany: (where, orderBy, take) =>
              tx.purchaseInvoice.findMany({
                where: {
                  AND: [where, { tenant_id: tenantId }, legalEntityScope],
                },
                include: {
                  vendor: true,
                  payments: { where: { cancelled_at: null } },
                  lines: PURCHASE_INVOICE_LIST_LINES,
                  reversals: ACTIVE_REVERSALS_INCLUDE,
                  holds: UNRELEASED_HOLD,
                },
                orderBy,
                take,
              }),
            mapRow: (row) => toPurchaseInvoiceListRow(row),
            readSortValue: (row, prismaField) =>
              row[prismaField as keyof typeof row],
          },
        );
      },
    );
  }

  /** Same resolver as the list, no keyset and no sort (ADR-0035 §5). */
  cappedListCount(
    query: PurchaseInvoiceListFilters,
    scopeContextHeader: string | undefined,
  ) {
    return this.scopeContext.read(
      scopeContextHeader,
      { id: 'PurchaseInvoiceController.cappedCount' },
      async ({ tx, tenantId }) => {
        assertValidPurchaseInvoiceStatus(query.status);
        assertValidPurchaseInvoiceDue(query.due);
        const { authorizedLegalEntityIds } =
          await resolveAuthorizedPurchaseScope(tx, this.siteContext, tenantId);
        return cappedPurchaseInvoiceListCount(tx, {
          AND: [
            buildPurchaseInvoiceListWhere(tenantId, query),
            purchaseLegalEntityWhere(authorizedLegalEntityIds),
          ],
        });
      },
    );
  }
}
