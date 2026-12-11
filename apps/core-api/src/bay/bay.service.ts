import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type BayKind, Prisma, WorkshopOrderStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { CreateBayDto, ListBaysQueryDto, UpdateBayDto } from './dto/bay.dto.js';

@Injectable()
export class BayService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  private mapBay(bay: {
    id: string;
    name: string;
    kind: BayKind;
    is_active: boolean;
    sort_order: number;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: bay.id,
      name: bay.name,
      kind: bay.kind,
      isActive: bay.is_active,
      sortOrder: bay.sort_order,
      createdAt: bay.createdAt,
      updatedAt: bay.updatedAt,
    };
  }

  private mapUniqueConstraintError(error: unknown) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw new ConflictException('Bay name already exists');
    }
  }

  async findAll(query: ListBaysQueryDto) {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const where = {
      tenant_id: tenantId,
      site_id: siteId,
      ...(query.includeInactive ? {} : { is_active: true }),
    };

    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 25));
    const skip = (page - 1) * limit;

    const [bays, total] = await Promise.all([
      this.prisma.bay.findMany({
        where,
        orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
        skip,
        take: limit,
      }),
      this.prisma.bay.count({ where }),
    ]);

    return {
      data: bays.map((bay) => this.mapBay(bay)),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async findOne(id: string) {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const bay = await this.prisma.bay.findFirst({
      where: { id, tenant_id: tenantId, site_id: siteId },
    });
    if (!bay) {
      throw new NotFoundException(`Bay with ID ${id} not found`);
    }
    return this.mapBay(bay);
  }

  /** Open orders on the bay, shown before it is deactivated (tenant- and site-scoped). */
  async getDeactivationImpact(id: string) {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const existing = await this.prisma.bay.findFirst({
      where: { id, tenant_id: tenantId, site_id: siteId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException(`Bay with ID ${id} not found`);
    }
    const openOrders = await this.prisma.workshopOrder.count({
      where: {
        bay_id: id,
        tenant_id: tenantId,
        site_id: siteId,
        status: {
          in: [
            WorkshopOrderStatus.SCHEDULED,
            WorkshopOrderStatus.INTAKE,
            WorkshopOrderStatus.IN_PROGRESS,
          ],
        },
      },
    });
    return { openOrders };
  }

  async create(dto: CreateBayDto) {
    try {
      const [tenantId, siteId] = await Promise.all([
        this.tenantContext.getTenantId(),
        this.siteContext.getSiteId(),
      ]);
      // A new bay goes to the end of the list unless an order is given.
      const sortOrder =
        dto.sortOrder ?? (await this.nextSortOrder(tenantId, siteId));
      const created = await this.prisma.bay.create({
        data: {
          site_id: siteId,
          name: dto.name.trim(),
          kind: dto.kind ?? 'OTHER',
          is_active: dto.isActive ?? true,
          sort_order: sortOrder,
        } as Prisma.BayUncheckedCreateInput,
      });
      return this.mapBay(created);
    } catch (error) {
      this.mapUniqueConstraintError(error);
      throw error;
    }
  }

  private async nextSortOrder(tenantId: string, siteId: string) {
    const last = await this.prisma.bay.aggregate({
      where: { tenant_id: tenantId, site_id: siteId },
      _max: { sort_order: true },
    });
    return (last._max.sort_order ?? -1) + 1;
  }

  async update(id: string, dto: UpdateBayDto) {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const existing = await this.prisma.bay.findFirst({
      where: { id, tenant_id: tenantId, site_id: siteId },
    });
    if (!existing) {
      throw new NotFoundException(`Bay with ID ${id} not found`);
    }

    try {
      const result = await this.prisma.bay.updateMany({
        where: { id, tenant_id: tenantId, site_id: siteId },
        data: {
          ...(dto.name !== undefined && { name: dto.name.trim() }),
          ...(dto.kind !== undefined && { kind: dto.kind }),
          ...(dto.isActive !== undefined && { is_active: dto.isActive }),
          ...(dto.sortOrder !== undefined && { sort_order: dto.sortOrder }),
        },
      });
      if (result.count === 0) {
        throw new NotFoundException(`Bay with ID ${id} not found`);
      }
      const updated = await this.prisma.bay.findFirst({
        where: { id, tenant_id: tenantId, site_id: siteId },
      });
      if (!updated) {
        throw new NotFoundException(`Bay with ID ${id} not found`);
      }

      return this.mapBay(updated);
    } catch (error) {
      this.mapUniqueConstraintError(error);
      throw error;
    }
  }

  async remove(id: string) {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const existing = await this.prisma.bay.findFirst({
      where: { id, tenant_id: tenantId, site_id: siteId },
    });
    if (!existing) {
      throw new NotFoundException(`Bay with ID ${id} not found`);
    }

    if (existing.is_active) {
      const linkedOrders = await this.prisma.workshopOrder.count({
        where: { bay_id: id, tenant_id: tenantId, site_id: siteId },
      });
      if (linkedOrders > 0) {
        throw new ConflictException(
          `Cannot delete bay with ${linkedOrders} linked workshop orders`,
        );
      }
      const result = await this.prisma.bay.updateMany({
        where: { id, tenant_id: tenantId, site_id: siteId },
        data: { is_active: false },
      });
      if (result.count === 0) {
        throw new NotFoundException(`Bay with ID ${id} not found`);
      }
      const updated = await this.prisma.bay.findFirst({
        where: { id, tenant_id: tenantId, site_id: siteId },
      });
      if (!updated) {
        throw new NotFoundException(`Bay with ID ${id} not found`);
      }
      return { id: updated.id, isActive: updated.is_active };
    }

    await this.hardDelete(id, tenantId, siteId);
    return { id, deleted: true };
  }

  /**
   * Counts references and deletes in one serializable transaction: a
   * concurrent assignment of the bay to an order, task or booking request
   * aborts one side (P2034 -> 409) instead of the FK silently nulling
   * `bay_id` on a workshop order.
   */
  private async hardDelete(id: string, tenantId: string, siteId: string) {
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const where = { bay_id: id, tenant_id: tenantId };
          const [orders, tasks, bookingRequests] = await Promise.all([
            tx.workshopOrder.count({ where: { ...where, site_id: siteId } }),
            tx.workshopTask.count({ where }),
            tx.workshopBookingRequest.count({ where }),
          ]);
          const parts = [
            [orders, 'workshop orders'],
            [tasks, 'workshop tasks'],
            [bookingRequests, 'booking requests'],
          ]
            .filter(([count]) => (count as number) > 0)
            .map(([count, label]) => `${count as number} ${label as string}`);
          if (parts.length > 0) {
            throw new ConflictException(
              `Cannot delete bay with linked ${parts.join(', ')}`,
            );
          }
          await tx.bay.deleteMany({
            where: { id, tenant_id: tenantId, site_id: siteId },
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2034'
      ) {
        throw new ConflictException(
          'Bay is being referenced concurrently; retry the delete',
        );
      }
      throw error;
    }
  }
}
