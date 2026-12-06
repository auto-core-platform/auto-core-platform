import { ForbiddenException, Injectable } from '@nestjs/common';
import { TenantContextService } from '../../../common/services/tenant-context.service.js';
import { PermissionResolver } from '../../../permissions/permission-resolver.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { ScannerDuplicateWritePageResponseDto } from './scanner-duplicate-writes.dto.js';

const DEFAULT_PAGE_SIZE = 25;

/** Read side of "Mögliche Doppelbuchungen": flagged `ScannerWrite` rows, newest first (ADR-0044 section 7). */
@Injectable()
export class ScannerDuplicateWritesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly permissions: PermissionResolver,
  ) {}

  async list(
    page = 1,
    pageSize = DEFAULT_PAGE_SIZE,
  ): Promise<ScannerDuplicateWritePageResponseDto> {
    const user = this.tenantContext.getAuthenticatedUser();
    const tenantId = user?.tenantId;
    const access = await this.permissions.resolveUser(user);
    if (!user || !tenantId || !access?.permissions.has('api_key.read')) {
      throw new ForbiddenException(
        'Only tenant owners and admins can manage scanner integrations.',
      );
    }
    const where = { tenant_id: tenantId, flagged_duplicate: true };
    const [rows, total] = await Promise.all([
      this.prisma.scannerWrite.findMany({
        where,
        orderBy: [{ committed_at: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          user: { select: { email: true } },
          catalog_item: { select: { sku: true, name: true } },
        },
      }),
      this.prisma.scannerWrite.count({ where }),
    ]);
    const earlierIds = rows.flatMap((r) =>
      r.duplicate_of_id ? [r.duplicate_of_id] : [],
    );
    const earlier = await this.prisma.scannerWrite.findMany({
      where: { tenant_id: tenantId, id: { in: earlierIds } },
      select: { id: true, committed_at: true },
    });
    const earlierAt = new Map(earlier.map((e) => [e.id, e.committed_at]));
    return {
      data: rows.map((row) => ({
        id: row.id,
        operation: row.operation,
        userEmail: row.user.email,
        catalogItemId: row.catalog_item_id,
        articleNumber: row.catalog_item.sku,
        articleName: row.catalog_item.name,
        quantity: row.quantity.toFixed(3),
        committedAt: row.committed_at,
        earlierCommittedAt: row.duplicate_of_id
          ? (earlierAt.get(row.duplicate_of_id) ?? null)
          : null,
        movementGroupId: row.movement_group_id,
      })),
      total,
      page,
      pageSize,
    };
  }
}
