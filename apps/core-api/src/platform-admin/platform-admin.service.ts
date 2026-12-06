import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Prisma as PrismaTypes } from '@prisma/client';
import {
  CreatePlatformTenantDto,
  ListPlatformTenantsQueryDto,
  UpdatePlatformTenantDto,
} from './dto/platform-tenant.dto.js';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';
import { seedPickerlInspectionTemplate } from '../prisma/fixtures/pickerl-inspection-template.fixture.js';
import { seedAnnahmeCheckInspectionTemplate } from '../prisma/fixtures/annahme-check-inspection-template.fixture.js';
import { seedVehicleEquipmentOptions } from '../vehicle/equipment/seed-vehicle-equipment-options.js';
import { advanceScopeEpoch } from '../auth/scope-epoch.js';

type PlatformTenantRecord = PrismaTypes.TenantGetPayload<{
  include: {
    _count: {
      select: { memberships: true };
    };
  };
}>;

@Injectable()
export class PlatformAdminService {
  constructor(private readonly systemPrisma: SystemPrismaService) {}

  async findAll(query: ListPlatformTenantsQueryDto) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 25));
    const skip = (page - 1) * limit;
    const where = this.buildTenantWhere(query);

    const [tenants, total] = await Promise.all([
      this.systemPrisma.tenant.findMany({
        where,
        include: {
          _count: {
            select: { memberships: true },
          },
        },
        orderBy: [{ created_at: 'asc' }],
        skip,
        take: limit,
      }),
      this.systemPrisma.tenant.count({ where }),
    ]);

    return {
      data: tenants.map((tenant) => this.mapTenant(tenant)),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async create(dto: CreatePlatformTenantDto) {
    try {
      const tenant = await this.systemPrisma.$transaction(async (tx) => {
        const createdTenant = await tx.tenant.create({
          data: {
            name: dto.name.trim(),
            slug: dto.slug.trim().toLowerCase(),
          },
          include: {
            _count: {
              select: { memberships: true },
            },
          },
        });

        await tx.financeSettings.create({
          data: this.buildDefaultFinanceSettings(createdTenant.id),
        });
        await seedPickerlInspectionTemplate(tx, createdTenant.id);
        await seedAnnahmeCheckInspectionTemplate(tx, createdTenant.id);
        await seedVehicleEquipmentOptions(tx, createdTenant.id);

        return createdTenant;
      });

      return this.mapTenant(tenant);
    } catch (error) {
      throw this.mapPersistenceError(error);
    }
  }

  async update(
    id: string,
    dto: UpdatePlatformTenantDto,
    actorTenantId?: string,
  ) {
    if (dto.isActive === false && actorTenantId === id) {
      throw new ConflictException({
        code: 'PLATFORM_TENANT_SELF_DEACTIVATION_FORBIDDEN',
      });
    }
    try {
      const updatedTenant = await this.systemPrisma.$transaction(async (tx) => {
        const row = await tx.tenant.update({
          where: { id },
          data: {
            ...(dto.name !== undefined && { name: dto.name.trim() }),
            ...(dto.slug !== undefined && {
              slug: dto.slug.trim().toLowerCase(),
            }),
            ...(dto.isActive !== undefined && { is_active: dto.isActive }),
            ...(dto.customFieldsEnabled !== undefined && {
              custom_fields_enabled: dto.customFieldsEnabled,
            }),
            ...(dto.publicApiWriteEnabled !== undefined && {
              public_api_write_enabled: dto.publicApiWriteEnabled,
            }),
          },
          include: {
            _count: {
              select: { memberships: true },
            },
          },
        });
        if (dto.isActive !== undefined) {
          await advanceScopeEpoch(tx, {
            kind: 'tenantAuthorization',
            tenantId: id,
          });
        }
        return row;
      });

      return this.mapTenant(updatedTenant);
    } catch (error) {
      throw this.mapPersistenceError(error);
    }
  }

  private buildTenantWhere(
    query: ListPlatformTenantsQueryDto,
  ): PrismaTypes.TenantWhereInput {
    const search = query.search?.trim();

    return {
      ...(query.includeInactive ? {} : { is_active: true }),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { slug: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
  }

  private buildDefaultFinanceSettings(tenantId: string) {
    const currentYear = new Date().getFullYear();

    return {
      tenant_id: tenantId,
      fiscal_year_start_month: 1,
      lock_date: null,
      next_invoice_number: 1,
      invoice_prefix: 'RE-{YYYY}-',
      next_sales_order_number: 1001,
      sales_order_prefix: `SO-${currentYear}-`,
      next_workshop_order_number: 1,
      workshop_order_prefix: `WO-${currentYear}-`,
    };
  }

  private mapTenant(tenant: PlatformTenantRecord) {
    return {
      id: tenant.id,
      name: tenant.name,
      slug: tenant.slug,
      isActive: tenant.is_active,
      customFieldsEnabled: tenant.custom_fields_enabled,
      publicApiWriteEnabled: tenant.public_api_write_enabled,
      memberCount: tenant._count.memberships,
      createdAt: tenant.created_at,
      updatedAt: tenant.updated_at,
    };
  }

  private mapPersistenceError(error: unknown): Error {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      return new ConflictException('Tenant name or slug already exists.');
    }

    return error instanceof Error ? error : new Error(String(error));
  }
}
