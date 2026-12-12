import { Injectable } from '@nestjs/common';
import { PURCHASE_ORDER_ITEMS_ORDERED } from './purchase-order-item-order.js';
import { ScopeContextSnapshotService } from '../auth/scope-context/scope-context-snapshot.service.js';
import {
  cappedPurchaseOrderListCount,
  fetchKeysetListPage,
} from '../common/list-cursor/index.js';
import {
  PURCHASE_ORDER_CURSOR_ENDPOINT,
  assertNoPurchaseOrderOffsetParams,
  buildPurchaseOrderCursorWhere,
  purchaseOrderListFilterContext,
  resolvePurchaseOrderCursorLimit,
  resolvePurchaseOrderCursorSort,
  type PurchaseOrderCursorQuery,
  type PurchaseOrderListFilters,
} from './purchase-order-list-cursor.js';

/**
 * Cursor list and capped count of the purchase order list (ADR-0035), both behind the Scope Context
 * (ADR-0038). The offset list stays in {@link PurchaseService.findAll}.
 */
@Injectable()
export class PurchaseOrderListService {
  constructor(private readonly scopeContext: ScopeContextSnapshotService) {}

  findAllWithCursor(
    query: PurchaseOrderCursorQuery,
    scopeContextHeader: string | undefined,
  ) {
    return this.scopeContext.read(
      scopeContextHeader,
      { id: 'PurchaseController.findAll' },
      ({ tx, tenantId, siteId, scopeContextDigest }) => {
        assertNoPurchaseOrderOffsetParams(query);
        const { field, direction, config } = resolvePurchaseOrderCursorSort(
          query.sortField,
          query.sortDirection,
        );
        return fetchKeysetListPage(
          {
            endpoint: PURCHASE_ORDER_CURSOR_ENDPOINT,
            tenantId,
            siteId,
            scopeContextDigest,
            filterHashInput: purchaseOrderListFilterContext(query),
            sortField: field,
            sortDirection: direction,
            sortConfig: config,
            cursor: query.cursor,
            limit: resolvePurchaseOrderCursorLimit(query.limit),
            baseWhere: buildPurchaseOrderCursorWhere(tenantId, siteId, query),
          },
          {
            findMany: (where, orderBy, take) =>
              tx.purchaseOrder.findMany({
                where: {
                  AND: [where, { tenant_id: tenantId, site_id: siteId }],
                },
                include: { vendor: true, items: PURCHASE_ORDER_ITEMS_ORDERED },
                orderBy,
                take,
              }),
            mapRow: (row) => row,
            readSortValue: (row, prismaField) =>
              row[prismaField as keyof typeof row],
          },
        );
      },
    );
  }

  /** Same resolver as the list, no keyset and no sort (ADR-0035 §5). */
  cappedListCount(
    query: PurchaseOrderListFilters &
      Pick<PurchaseOrderCursorQuery, 'page' | 'pageSize'>,
    scopeContextHeader: string | undefined,
  ) {
    return this.scopeContext.read(
      scopeContextHeader,
      { id: 'PurchaseController.cappedCount' },
      ({ tx, tenantId, siteId }) => {
        assertNoPurchaseOrderOffsetParams(query);
        return cappedPurchaseOrderListCount(
          tx,
          { tenantId, siteId },
          buildPurchaseOrderCursorWhere(tenantId, siteId, query),
        );
      },
    );
  }
}
