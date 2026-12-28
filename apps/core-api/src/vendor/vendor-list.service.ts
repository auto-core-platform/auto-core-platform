import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ScopeContextSnapshotService } from '../auth/scope-context/scope-context-snapshot.service.js';
import {
  cappedVendorListCount,
  fetchKeysetListPage,
} from '../common/list-cursor/index.js';
import {
  VENDOR_LINKED_COUNT_SELECT,
  sumLinkedRecords,
} from './vendor.service.js';
import {
  VENDOR_CURSOR_ENDPOINT,
  assertNoVendorOffsetParams,
  buildVendorCursorWhere,
  resolveVendorCursorLimit,
  resolveVendorCursorSort,
  vendorListFilterContext,
  vendorVisibilityWhere,
  type VendorCursorQuery,
  type VendorListFilters,
} from './vendor-list-cursor.js';
import { vendorSearchOptions } from './vendor-search-access.js';
import { vendorSearchMatch } from './vendor-search.js';
import { resolveVendorSearchWhere } from './vendor-search-where.js';

/**
 * Cursor list and capped count of the supplier list (ADR-0035), both behind the Scope Context (ADR-0038).
 * The offset list stays in {@link VendorService.findAll}.
 */
@Injectable()
export class VendorListService {
  constructor(
    private readonly scopeContext: ScopeContextSnapshotService,
    private readonly tenantContext: TenantContextService,
    private readonly permissions: PermissionResolver,
    private readonly prisma: PrismaService,
  ) {}

  /** Adds search and brand restriction to the offset query; `match` adds the reason shown per row. */
  async restrictOffsetQuery<Q extends { where?: object }>(
    query: Q,
    filters: {
      search?: string;
      brandWhere?: Prisma.VendorWhereInput;
      includeInactive: boolean;
    },
  ) {
    const { search, brandWhere } = filters;
    const scope: Prisma.VendorWhereInput = search
      ? vendorVisibilityWhere(await this.tenantContext.getTenantId(), filters)
      : {};
    const searched = await this.searchWith(
      this.prisma,
      brandWhere ? { AND: [scope, brandWhere] } : scope,
      search,
    );
    const restrictions = [searched.where, brandWhere].filter(
      (where) => where !== undefined,
    );
    return {
      args:
        restrictions.length > 0
          ? { ...query, where: { AND: [query.where ?? {}, ...restrictions] } }
          : query,
      match: searched.match,
    };
  }

  /** The search restriction inside `scope` and the reason per row; without a search both change nothing. */
  private async searchWith(
    db: Parameters<typeof resolveVendorSearchWhere>[0],
    scope: Prisma.VendorWhereInput,
    text: string | undefined,
  ) {
    if (!text) {
      return {
        where: undefined,
        match: <T extends { name: string }>(row: T) => row,
      };
    }
    const options = await vendorSearchOptions(
      this.tenantContext,
      this.permissions,
    );
    return {
      where: await resolveVendorSearchWhere(db, scope, text, options),
      match: <T extends { name: string }>(row: T) => ({
        ...row,
        search_match: vendorSearchMatch(row, text, options),
      }),
    };
  }

  findAllWithCursor(
    query: VendorCursorQuery,
    scopeContextHeader: string | undefined,
  ) {
    return this.scopeContext.read(
      scopeContextHeader,
      { id: 'VendorController.findAll', scope: 'tenant' },
      async ({ tx, tenantId, siteId, scopeContextDigest }) => {
        assertNoVendorOffsetParams(query);
        const { field, direction, config } = resolveVendorCursorSort(
          query.sortField,
          query.sortDirection,
        );
        const search = await this.searchWith(
          tx,
          vendorVisibilityWhere(tenantId, query),
          query.search,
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
            baseWhere: buildVendorCursorWhere(tenantId, query, search.where),
          },
          {
            findMany: (where, orderBy, take) =>
              tx.vendor.findMany({
                where: { AND: [where, { tenant_id: tenantId }] },
                include: {
                  supportedBrands: true,
                  _count: { select: VENDOR_LINKED_COUNT_SELECT },
                },
                orderBy,
                take,
              }),
            mapRow: ({ _count, ...row }) =>
              search.match({
                ...row,
                linked_records_count: sumLinkedRecords(_count),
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
      async ({ tx, tenantId }) => {
        assertNoVendorOffsetParams(query);
        const search = await this.searchWith(
          tx,
          vendorVisibilityWhere(tenantId, query),
          query.search,
        );
        return cappedVendorListCount(
          tx,
          buildVendorCursorWhere(tenantId, query, search.where),
        );
      },
    );
  }
}
