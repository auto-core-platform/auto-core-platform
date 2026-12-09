import { Injectable } from '@nestjs/common';
import { ScopeContextSnapshotService } from '../auth/scope-context/scope-context-snapshot.service.js';
import {
  cappedVendorListCount,
  fetchKeysetListPage,
} from '../common/list-cursor/index.js';
import {
  VENDOR_CURSOR_ENDPOINT,
  assertNoVendorOffsetParams,
  buildVendorCursorWhere,
  resolveVendorCursorLimit,
  resolveVendorCursorSort,
  vendorListFilterContext,
  type VendorCursorQuery,
  type VendorListFilters,
} from './vendor-list-cursor.js';

/**
 * Cursor list and capped count of the supplier list (ADR-0035), both behind the Scope Context (ADR-0038).
 * The offset list stays in {@link VendorService.findAll}.
 */
@Injectable()
export class VendorListService {
  constructor(private readonly scopeContext: ScopeContextSnapshotService) {}

  findAllWithCursor(
    query: VendorCursorQuery,
    scopeContextHeader: string | undefined,
  ) {
    return this.scopeContext.read(
      scopeContextHeader,
      { id: 'VendorController.findAll', scope: 'tenant' },
      ({ tx, tenantId, siteId, scopeContextDigest }) => {
        assertNoVendorOffsetParams(query);
        const { field, direction, config } = resolveVendorCursorSort(
          query.sortField,
          query.sortDirection,
        );
        return fetchKeysetListPage(
          {
            endpoint: VENDOR_CURSOR_ENDPOINT,
            tenantId,
            siteId,
            scopeContextDigest,
            filterHashInput: vendorListFilterContext(query),
            sortField: field,
            sortDirection: direction,
            sortConfig: config,
            cursor: query.cursor,
            limit: resolveVendorCursorLimit(query.limit),
            baseWhere: buildVendorCursorWhere(tenantId, query),
          },
          {
            findMany: (where, orderBy, take) =>
              tx.vendor.findMany({
                where: { AND: [where, { tenant_id: tenantId }] },
                include: {
                  supportedBrands: true,
                  _count: {
                    select: {
                      purchase_orders: true,
                      purchase_invoices: true,
                      vehicle_purchases: true,
                      vendorArticles: true,
                    },
                  },
                },
                orderBy,
                take,
              }),
            mapRow: ({ _count, ...row }) => ({
              ...row,
              linked_records_count:
                _count.purchase_orders +
                _count.purchase_invoices +
                _count.vehicle_purchases +
                _count.vendorArticles,
            }),
            readSortValue: (row, prismaField) =>
              row[prismaField as keyof typeof row],
          },
        );
      },
    );
  }

  /** Same resolver as the list, no keyset and no sort (ADR-0035 §5). */
  cappedListCount(
    query: VendorListFilters & Pick<VendorCursorQuery, 'page' | 'pageSize'>,
    scopeContextHeader: string | undefined,
  ) {
    return this.scopeContext.read(
      scopeContextHeader,
      { id: 'VendorController.cappedCount', scope: 'tenant' },
      ({ tx, tenantId }) => {
        assertNoVendorOffsetParams(query);
        return cappedVendorListCount(
          tx,
          buildVendorCursorWhere(tenantId, query),
        );
      },
    );
  }
}
