import { Injectable } from '@nestjs/common';
import { ScopeContextSnapshotService } from '../auth/scope-context/scope-context-snapshot.service.js';
import {
  cappedInventoryCountListCount,
  fetchKeysetListPage,
} from '../common/list-cursor/index.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { InventoryCountResponseDto } from './dto/inventory-count-response.dto.js';
import {
  INVENTORY_COUNT_CURSOR_ENDPOINT,
  assertNoInventoryCountOffsetParams,
  buildInventoryCountCursorWhere,
  inventoryCountListFilterContext,
  resolveInventoryCountCursorLimit,
  resolveInventoryCountCursorSort,
  type InventoryCountCursorQuery,
} from './inventory-count-list-cursor.js';
import { loadLineProgress } from './inventory-count-line-progress.js';
import {
  inventoryCountActorInclude,
  serializeInventoryCount,
} from './inventory-count-serializer.js';

/**
 * Cursor list and capped count of the stocktake list (ADR-0035), both behind the Scope Context (ADR-0038).
 * The unpaged list stays in {@link InventoryCountService.list}.
 */
@Injectable()
export class InventoryCountCursorListService {
  constructor(
    private readonly scopeContext: ScopeContextSnapshotService,
    private readonly prisma: PrismaService,
  ) {}

  async findAllWithCursor(
    query: InventoryCountCursorQuery,
    scopeContextHeader: string | undefined,
  ) {
    const { page, tenantId } = await this.scopeContext.read(
      scopeContextHeader,
      { id: 'InventoryCountController.list' },
      async ({ tx, tenantId, siteId, scopeContextDigest }) => {
        assertNoInventoryCountOffsetParams(query);
        const { field, direction, config } = resolveInventoryCountCursorSort(
          query.sortField,
          query.sortDirection,
        );
        const result = await fetchKeysetListPage(
          {
            endpoint: INVENTORY_COUNT_CURSOR_ENDPOINT,
            tenantId,
            siteId,
            scopeContextDigest,
            filterHashInput: inventoryCountListFilterContext(query),
            sortField: field,
            sortDirection: direction,
            sortConfig: config,
            cursor: query.cursor,
            limit: resolveInventoryCountCursorLimit(query.limit),
            baseWhere: buildInventoryCountCursorWhere(tenantId, siteId, query),
          },
          {
            findMany: (where, orderBy, take) =>
              tx.inventoryCount.findMany({
                where: {
                  AND: [where, { tenant_id: tenantId, site_id: siteId }],
                },
                include: inventoryCountActorInclude(tenantId),
                orderBy,
                take,
              }),
            mapRow: (row) => row,
            readSortValue: (row, prismaField) =>
              row[prismaField as keyof typeof row],
          },
        );
        return { page: result, tenantId };
      },
    );
    const progress = await loadLineProgress(
      this.prisma,
      tenantId,
      page.data.map((row) => row.id),
    );
    const data: InventoryCountResponseDto[] = page.data.map((row) =>
      serializeInventoryCount(
        { ...row, lines: [] },
        progress.get(row.id) ?? { lineCount: 0, countedLineCount: 0 },
      ),
    );
    return { ...page, data };
  }

  /** Same resolver as the list, no keyset and no sort (ADR-0035 §5). */
  cappedListCount(
    query: Omit<
      InventoryCountCursorQuery,
      'sortField' | 'sortDirection' | 'limit' | 'cursor'
    >,
    scopeContextHeader: string | undefined,
  ) {
    return this.scopeContext.read(
      scopeContextHeader,
      { id: 'InventoryCountController.cappedCount' },
      ({ tx, tenantId, siteId }) => {
        assertNoInventoryCountOffsetParams(query);
        return cappedInventoryCountListCount(
          tx,
          { tenantId, siteId },
          buildInventoryCountCursorWhere(tenantId, siteId, query),
        );
      },
    );
  }
}
