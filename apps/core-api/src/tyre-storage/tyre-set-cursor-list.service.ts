import { Inject, Injectable } from '@nestjs/common';
import { ScopeContextSnapshotService } from '../auth/scope-context/scope-context-snapshot.service.js';
import {
  cappedTyreSetListCount,
  fetchKeysetListPage,
} from '../common/list-cursor/index.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { canReadCustomerData } from '../permissions/customer-read-access.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { loadTyreSetIdsByCondition } from './tyre-set-condition.js';
import { canSeeTyreStorageFee } from './tyre-storage-access.js';
import { withStorageFeeOpen } from './tyre-set-fee-open.js';
import { withPreparedSince } from './tyre-set-staging.read.js';
import { feeOpenPeriodClauses } from './tyre-storage-fee.helpers.js';
import { TyreStorageClock } from './tyre-storage.clock.js';
import {
  TYRE_SET_CURSOR_ENDPOINT,
  assertNoTyreSetOffsetParams,
  buildTyreSetCursorWhere,
  resolveTyreSetCursorLimit,
  resolveTyreSetCursorSort,
  tyreSetListFilterContext,
  type TyreSetCursorQuery,
} from './tyre-set-list-cursor.js';
import type { TyreSetFeeOpenClauses } from './tyre-set-list.query.js';
import { tyreSetListInclude } from './tyre-set-list.read.js';
import { toTyreSetListRowDto } from './tyre-set-list.mapper.js';
import {
  loadLatestTyreMeasurements,
  withLatestMeasurement,
} from './tyre-set-latest-measurement.js';

/**
 * Cursor list and capped count of the tyre storage list (ADR-0035), both behind the Scope Context
 * (ADR-0038). The offset list stays in {@link TyreStorageService.list}.
 */
@Injectable()
export class TyreSetCursorListService {
  constructor(
    private readonly scopeContext: ScopeContextSnapshotService,
    private readonly prisma: PrismaService,
    private readonly clock: TyreStorageClock,
    private readonly tenantContext: TenantContextService,
    @Inject(PermissionResolver)
    private readonly permissionResolver?: PermissionResolver,
  ) {}

  async findAllWithCursor(
    query: TyreSetCursorQuery,
    scopeContextHeader: string | undefined,
  ) {
    const { page, scope } = await this.scopeContext.read(
      scopeContextHeader,
      { id: 'TyreStorageController.list' },
      async ({ tx, tenantId, siteId, scopeContextDigest }) => {
        assertNoTyreSetOffsetParams(query);
        const canReadCustomer = await canReadCustomerData(
          this.tenantContext,
          this.permissionResolver,
        );
        const { field, direction, config } = resolveTyreSetCursorSort(
          query.sortField,
          query.sortDirection,
        );
        const result = await fetchKeysetListPage(
          {
            endpoint: TYRE_SET_CURSOR_ENDPOINT,
            tenantId,
            siteId,
            scopeContextDigest,
            filterHashInput: tyreSetListFilterContext(query),
            sortField: field,
            sortDirection: direction,
            sortConfig: config,
            cursor: query.cursor,
            limit: resolveTyreSetCursorLimit(query.limit),
            baseWhere: buildTyreSetCursorWhere(
              tenantId,
              siteId,
              query,
              await this.feeOpenClausesFor(tenantId, query.feeOpen),
              await loadTyreSetIdsByCondition(
                this.prisma,
                { tenantId, siteId },
                query.condition,
                this.clock.now(),
              ),
            ),
          },
          {
            findMany: (where, orderBy, take) =>
              tx.tyreSet.findMany({
                where: {
                  AND: [where, { tenant_id: tenantId, site_id: siteId }],
                },
                include: tyreSetListInclude(canReadCustomer),
                orderBy,
                take,
              }),
            mapRow: (row) => toTyreSetListRowDto(row, canReadCustomer),
            readSortValue: (row, prismaField) =>
              row[prismaField as keyof typeof row],
          },
        );
        return { page: result, scope: { tenantId, siteId } };
      },
    );
    const latest = await loadLatestTyreMeasurements(
      this.prisma,
      scope,
      page.data.map((row) => row.id),
    );
    return {
      ...page,
      data: await withPreparedSince(
        this.prisma,
        scope,
        await withStorageFeeOpen(
          this.prisma,
          {
            tenantId: scope.tenantId,
            now: this.clock.now(),
            canSeeFee: canSeeTyreStorageFee(this.tenantContext),
          },
          page.data.map((row) =>
            withLatestMeasurement(row, latest.get(row.id)),
          ),
        ),
      ),
    };
  }

  /** Same resolver as the list, no keyset and no sort (ADR-0035 §5). */
  cappedListCount(
    query: Omit<
      TyreSetCursorQuery,
      'sortField' | 'sortDirection' | 'limit' | 'cursor'
    >,
    scopeContextHeader: string | undefined,
  ) {
    return this.scopeContext.read(
      scopeContextHeader,
      { id: 'TyreStorageController.cappedCount' },
      async ({ tx, tenantId, siteId }) => {
        assertNoTyreSetOffsetParams(query);
        return cappedTyreSetListCount(
          tx,
          { tenantId, siteId },
          buildTyreSetCursorWhere(
            tenantId,
            siteId,
            query,
            await this.feeOpenClausesFor(tenantId, query.feeOpen),
            await loadTyreSetIdsByCondition(
              this.prisma,
              { tenantId, siteId },
              query.condition,
              this.clock.now(),
            ),
          ),
        );
      },
    );
  }

  private async feeOpenClausesFor(
    tenantId: string,
    feeOpen: boolean | undefined,
  ): Promise<TyreSetFeeOpenClauses> {
    if (!feeOpen) return null;
    const settings = await this.prisma.tyreStorageSettings.findFirst({
      where: { tenant_id: tenantId },
    });
    return settings ? feeOpenPeriodClauses(settings, this.clock.now()) : null;
  }
}
