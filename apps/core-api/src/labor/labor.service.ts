import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  BulkLaborOperationRateDto,
  CreateLaborOperationDto,
  ListLaborOperationsQueryDto,
  UpdateLaborOperationDto,
} from './dto/labor-operation.dto.js';
import {
  buildMakeBrandWhere,
  loadFitmentsByOperation,
  loadLaborResolveContext,
  resolveLaborValues,
  fixedPriceField,
} from './labor-resolve.helpers.js';
import { withStandardHours } from './labor-time-hours.js';
import {
  awToHours,
  loadTenantAwMinutes,
  resolveAwMinutes,
} from './labor-aw-hours.js';
import { rethrowAsConflict } from './labor-shared.helpers.js';
import {
  findLaborOperationMatches,
  inIdOrder,
  pinExactCode,
  rankByRelevance,
} from './labor-operation-match.js';
import { withIdTieBreak } from '../common/utils/stable-order-by.js';
import { siteDay } from '../common/i18n/vienna-date-time.js';
import { planBulkRate } from './labor-bulk-rate.helpers.js';
import {
  bulkCategoryWhere,
  bulkRateWhere,
  countReplacedPlans,
  writeBulkRate,
} from './labor-bulk-rate.write.js';
import { plannedOperationRate } from './labor-rate-change.helpers.js';

const SEARCH_LIMIT = 20;

/** AUT-4352: null removes the fixed price; an omitted field keeps what is stored. */
function fixedPriceUpdate(dto: UpdateLaborOperationDto) {
  return {
    ...(dto.fixedPriceNet !== undefined && {
      fixed_price_net: dto.fixedPriceNet,
    }),
    ...(dto.fixedPriceFollowsPriceGroup != null && {
      fixed_price_follows_price_group: dto.fixedPriceFollowsPriceGroup,
    }),
  };
}

@Injectable()
export class LaborService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async search(query?: string, workshopOrderId?: string, makeBrandId?: number) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const trimmedQuery = typeof query === 'string' ? query.trim() : '';
    const trimmedWorkshopOrderId =
      typeof workshopOrderId === 'string' ? workshopOrderId.trim() : '';
    if (!trimmedQuery) {
      throw new BadRequestException('q is required');
    }

    if (!trimmedWorkshopOrderId) {
      throw new BadRequestException('workshopOrderId is required');
    }

    const workshopOrder = await this.prisma.workshopOrder.findFirst({
      where: {
        id: trimmedWorkshopOrderId,
        tenant_id: tenantId,
        site_id: siteId,
      },
      select: {
        vehicle: {
          select: {
            make: true,
            model: true,
            year: true,
            engine_code: true,
            make_brand_id: true,
          },
        },
      },
    });

    if (!workshopOrder) {
      throw new NotFoundException(
        `Workshop order ${trimmedWorkshopOrderId} not found`,
      );
    }
    if (!workshopOrder.vehicle) {
      throw new BadRequestException(
        `Workshop order ${trimmedWorkshopOrderId} has no associated vehicle`,
      );
    }

    const makeWhere = buildMakeBrandWhere(
      makeBrandId ?? workshopOrder.vehicle.make_brand_id,
    );

    const matches = rankByRelevance(
      await findLaborOperationMatches(this.prisma, {
        where: {
          tenant_id: tenantId,
          is_active: true,
          ...(makeWhere ? { AND: [makeWhere] } : {}),
        },
        query: trimmedQuery,
      }),
    );
    const ids = matches.slice(0, SEARCH_LIMIT).map((match) => match.id);
    const laborOperations = inIdOrder(
      ids,
      await this.prisma.laborOperation.findMany({
        where: { tenant_id: tenantId, id: { in: ids } },
        select: {
          id: true,
          code: true,
          description: true,
          standard_aw: true,
          hourly_rate: true,
          fixed_price_net: true,
          category: { select: { name: true } },
        },
      }),
    );

    const awMinutes = await loadTenantAwMinutes(this.prisma, tenantId);

    return {
      data: laborOperations.map((operation) => ({
        id: operation.id,
        code: operation.code,
        description: operation.description,
        standardAw: Number(operation.standard_aw),
        standardHours: awToHours(operation.standard_aw, awMinutes).toNumber(),
        hourlyRate: Number(operation.hourly_rate),
        ...fixedPriceField(operation),
        categoryName: operation.category?.name ?? null,
      })),
      meta: {
        total: matches.length,
        limit: SEARCH_LIMIT,
      },
    };
  }

  // ── CRUD ──────────────────────────────────────────────────────────────

  private mapLaborOperation(
    operation: Prisma.LaborOperationGetPayload<{
      include: {
        category: { select: { id: true; name: true } };
        fitments: true;
      };
    }>,
  ) {
    return {
      id: operation.id,
      code: operation.code,
      description: operation.description,
      standardAw: Number(operation.standard_aw),
      hourlyRate: Number(operation.hourly_rate),
      internalCost:
        operation.internal_cost !== null
          ? Number(operation.internal_cost)
          : null,
      fixedPriceNet:
        operation.fixed_price_net === null ||
        operation.fixed_price_net === undefined
          ? null
          : Number(operation.fixed_price_net),
      fixedPriceFollowsPriceGroup:
        operation.fixed_price_follows_price_group === true,
      categoryId: operation.category_id,
      category: operation.category ?? null,
      isActive: operation.is_active,
      fitments: operation.fitments.map((f) => ({
        id: f.id,
        make: f.make,
        model: f.model,
        yearFrom: f.year_from,
        yearTo: f.year_to,
        engineCode: f.engine_code,
      })),
      createdAt: operation.createdAt,
      updatedAt: operation.updatedAt,
    };
  }

  async findAll(query: ListLaborOperationsQueryDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const {
      search,
      categoryId,
      makeBrandId,
      isActive = true,
      page = 1,
      limit = 25,
      sortField = 'code',
      sortDirection = 'asc',
    } = query;

    const where: Prisma.LaborOperationWhereInput = { tenant_id: tenantId };

    if (categoryId !== undefined) {
      where.category_id = categoryId;
    }

    const makeWhere = buildMakeBrandWhere(makeBrandId);
    if (makeWhere) {
      where.AND = [makeWhere];
    }

    if (isActive !== undefined) {
      where.is_active = isActive;
    }

    const SORT_FIELD_MAP: Record<string, string> = {
      code: 'code',
      description: 'description',
      standardAw: 'standard_aw',
      hourlyRate: 'hourly_rate',
      createdAt: 'createdAt',
    };

    const dbSortField = SORT_FIELD_MAP[sortField] ?? 'code';
    const safeSortDirection = sortDirection === 'desc' ? 'desc' : 'asc';
    const orderBy: Prisma.LaborOperationOrderByWithRelationInput = {
      [dbSortField]: safeSortDirection,
    };

    const safePage = Math.max(1, page);
    const safeLimit = Math.min(100, Math.max(1, limit));
    const skip = (safePage - 1) * safeLimit;

    const { data, total } = await this.findPage(
      { ...where, tenant_id: tenantId },
      search?.trim(),
      withIdTieBreak(orderBy),
      skip,
      safeLimit,
    );

    return {
      data: data.map((op) => this.mapLaborOperation(op)),
      meta: {
        total,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.max(1, Math.ceil(total / safeLimit)),
      },
    };
  }

  /** With a search term the matches are paged in memory, the exact code on top. */
  private async findPage(
    where: Prisma.LaborOperationWhereInput & { tenant_id: string },
    search: string | undefined,
    orderBy: Prisma.LaborOperationOrderByWithRelationInput[],
    skip: number,
    take: number,
  ) {
    const include = {
      category: { select: { id: true, name: true } },
      fitments: true,
    } as const;
    if (!search) {
      const [data, total] = await Promise.all([
        this.prisma.laborOperation.findMany({
          where,
          include,
          orderBy,
          skip,
          take,
        }),
        this.prisma.laborOperation.count({ where }),
      ]);
      return { data, total };
    }
    const matches = pinExactCode(
      await findLaborOperationMatches(this.prisma, {
        where,
        query: search,
        orderBy,
      }),
    );
    const ids = matches.slice(skip, skip + take).map((match) => match.id);
    const rows = await this.prisma.laborOperation.findMany({
      where: { tenant_id: where.tenant_id, id: { in: ids } },
      include,
    });
    return { data: inIdOrder(ids, rows), total: matches.length };
  }

  async findOne(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const operation = await this.prisma.laborOperation.findFirst({
      where: { id, tenant_id: tenantId },
      include: {
        category: { select: { id: true, name: true } },
        fitments: true,
      },
    });

    if (!operation) {
      throw new NotFoundException(`Labor operation with ID "${id}" not found`);
    }

    return this.mapLaborOperation(operation);
  }

  /**
   * Standard time and hourly rate that apply to this vehicle and customer:
   * the best matching fitment time, else the operation's; the customer's
   * active price-group rate, else the operation's. Read-only; stored lines
   * are never repriced.
   */
  async resolve(
    id: string,
    vehicleId?: string,
    customerId?: string,
    date?: string,
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const operation = await this.prisma.laborOperation.findFirst({
      where: { id, tenant_id: tenantId },
      select: {
        id: true,
        standard_aw: true,
        hourly_rate: true,
        fixed_price_net: true,
        fixed_price_follows_price_group: true,
      },
    });
    if (!operation) {
      throw new NotFoundException(`Labor operation with ID "${id}" not found`);
    }
    const context = await loadLaborResolveContext(this.prisma, tenantId, {
      vehicleId,
      customerId,
      date,
    });
    const fitments = context.vehicle
      ? ((await loadFitmentsByOperation(this.prisma, tenantId, [id])).get(id) ??
        [])
      : [];
    const planned =
      date && date > siteDay(new Date())
        ? await plannedOperationRate(this.prisma, tenantId, id, date)
        : null;
    const resolved = resolveLaborValues(
      planned ? { ...operation, hourly_rate: planned } : operation,
      fitments,
      context,
    );
    const awMinutes = await resolveAwMinutes(
      this.prisma,
      tenantId,
      vehicleId,
      await loadTenantAwMinutes(this.prisma, tenantId),
    );
    return withStandardHours(resolved, awMinutes);
  }

  async create(dto: CreateLaborOperationDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const existing = await this.prisma.laborOperation.findFirst({
      where: { tenant_id: tenantId, code: dto.code },
    });
    if (existing) {
      throw new ConflictException(
        `Labor operation with code "${dto.code}" already exists`,
      );
    }

    if (dto.categoryId) {
      const category = await this.prisma.laborCategory.findFirst({
        where: { id: dto.categoryId, tenant_id: tenantId },
        select: { id: true, is_active: true },
      });
      if (!category) {
        throw new NotFoundException(
          `Labor category with ID "${dto.categoryId}" not found`,
        );
      }
      if (!category.is_active) {
        throw new BadRequestException(
          `Labor category with ID "${dto.categoryId}" is not active`,
        );
      }
    }

    try {
      const created = await this.prisma.laborOperation.create({
        data: {
          tenant_id: tenantId,
          code: dto.code,
          description: dto.description,
          standard_aw: dto.standardAw,
          hourly_rate: dto.hourlyRate,
          internal_cost: dto.internalCost ?? null,
          fixed_price_net: dto.fixedPriceNet ?? null,
          fixed_price_follows_price_group:
            dto.fixedPriceFollowsPriceGroup ?? false,
          category_id: dto.categoryId ?? null,
          is_active: dto.isActive ?? true,
          fitments: dto.fitments
            ? {
                create: dto.fitments.map((f) => ({
                  make: f.make,
                  model: f.model,
                  year_from: f.yearFrom ?? null,
                  year_to: f.yearTo ?? null,
                  engine_code: f.engineCode ?? null,
                })),
              }
            : undefined,
        },
        include: {
          category: { select: { id: true, name: true } },
          fitments: true,
        },
      });

      return this.mapLaborOperation(created);
    } catch (error) {
      rethrowAsConflict(
        error,
        `Labor operation with code "${dto.code}" already exists`,
      );
    }
  }

  async update(id: string, dto: UpdateLaborOperationDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const operation = await this.prisma.laborOperation.findFirst({
      where: { id, tenant_id: tenantId },
    });

    if (!operation) {
      throw new NotFoundException(`Labor operation with ID "${id}" not found`);
    }

    this.assertNoNullsOnRequiredFields(dto);
    await this.assertCodeAvailable(tenantId, operation.code, dto.code);
    await this.assertCategoryValid(tenantId, dto.categoryId);

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const updateData = this.buildLaborUpdateData(dto);
        const updateResult = await tx.laborOperation.updateMany({
          where: { id, tenant_id: tenantId },
          data: updateData,
        });

        if (updateResult.count === 0) {
          throw new NotFoundException(
            `Labor operation with ID "${id}" not found`,
          );
        }

        if (dto.fitments !== undefined) {
          await this.syncLaborFitments(tx, tenantId, id, dto.fitments);
        }

        const refreshed = await tx.laborOperation.findFirst({
          where: { id, tenant_id: tenantId },
          include: {
            category: { select: { id: true, name: true } },
            fitments: true,
          },
        });

        if (!refreshed) {
          throw new NotFoundException(
            `Labor operation with ID "${id}" not found`,
          );
        }

        return refreshed;
      });

      return this.mapLaborOperation(updated);
    } catch (error) {
      rethrowAsConflict(
        error,
        `Labor operation with code "${dto.code}" already exists`,
      );
    }
  }

  private assertNoNullsOnRequiredFields(dto: UpdateLaborOperationDto) {
    const nullableFields = [
      'code',
      'description',
      'standardAw',
      'hourlyRate',
    ] as const;
    for (const field of nullableFields) {
      if (dto[field] === null) {
        throw new BadRequestException(`Field "${field}" cannot be null`);
      }
    }
  }

  private async assertCodeAvailable(
    tenantId: string,
    currentCode: string,
    nextCode?: string,
  ) {
    if (nextCode === undefined || nextCode === currentCode) {
      return;
    }
    const existing = await this.prisma.laborOperation.findFirst({
      where: { tenant_id: tenantId, code: nextCode },
    });
    if (existing) {
      throw new ConflictException(
        `Labor operation with code "${nextCode}" already exists`,
      );
    }
  }

  private async assertCategoryValid(
    tenantId: string,
    categoryId?: string | null,
  ) {
    if (categoryId === undefined || categoryId === null) {
      return;
    }
    const category = await this.prisma.laborCategory.findFirst({
      where: { id: categoryId, tenant_id: tenantId },
      select: { id: true, is_active: true },
    });
    if (!category) {
      throw new NotFoundException(
        `Labor category with ID "${categoryId}" not found`,
      );
    }
    if (!category.is_active) {
      throw new BadRequestException(
        `Labor category with ID "${categoryId}" is not active`,
      );
    }
  }

  private buildLaborUpdateData(
    dto: UpdateLaborOperationDto,
  ): Prisma.LaborOperationUpdateManyMutationInput {
    return {
      ...(dto.code !== undefined && { code: dto.code }),
      ...(dto.description !== undefined && { description: dto.description }),
      ...(dto.standardAw !== undefined && { standard_aw: dto.standardAw }),
      ...(dto.hourlyRate !== undefined && { hourly_rate: dto.hourlyRate }),
      ...(dto.internalCost !== undefined && {
        internal_cost: dto.internalCost,
      }),
      ...fixedPriceUpdate(dto),
      ...(dto.categoryId !== undefined && { category_id: dto.categoryId }),
      ...(dto.isActive !== undefined && { is_active: dto.isActive }),
    };
  }

  private async syncLaborFitments(
    tx: Prisma.TransactionClient,
    tenantId: string,
    laborOperationId: string,
    fitments: NonNullable<UpdateLaborOperationDto['fitments']>,
  ) {
    await tx.laborFitment.deleteMany({
      where: { tenant_id: tenantId, labor_operation_id: laborOperationId },
    });

    if (fitments.length > 0) {
      await tx.laborFitment.createMany({
        data: fitments.map((fitment) => ({
          tenant_id: tenantId,
          labor_operation_id: laborOperationId,
          make: fitment.make,
          model: fitment.model,
          year_from: fitment.yearFrom ?? null,
          year_to: fitment.yearTo ?? null,
          engine_code: fitment.engineCode ?? null,
        })),
      });
    }
  }

  /**
   * Changes the hourly rate of the active operations matching the filter, optionally with the
   * labor categories, today or from a later day. Only the selected current rates change (default:
   * the standard rate). Stored lines keep their snapshot.
   */
  async bulkUpdateRate(dto: BulkLaborOperationRateDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const today = siteDay(new Date());
    const validFrom = dto.validFrom ?? today;
    if (validFrom < today) {
      throw new BadRequestException({ code: 'LABOR_BULK_RATE_DATE_PAST' });
    }
    const where = await bulkRateWhere(this.prisma, tenantId, dto);
    const count = await this.prisma.laborOperation.count({ where });
    // AUT-4352: a fixed price is not derived from the rate, so those operations are left alone.
    const operations = await this.prisma.laborOperation.findMany({
      where: { ...where, fixed_price_net: null },
      select: { id: true, hourly_rate: true, category_id: true },
    });
    const categories = await this.findRatedCategories(
      tenantId,
      dto,
      operations,
    );
    const plan = planBulkRate(
      operations.map((row) => ({ id: row.id, rate: row.hourly_rate })),
      categories,
      dto,
      dto.includeRates,
    );
    if (
      [...plan.operations, ...plan.categories].some(({ rate }) => rate.lte(0))
    ) {
      throw new BadRequestException({ code: 'LABOR_BULK_RATE_NOT_POSITIVE' });
    }
    const plannedCount = await countReplacedPlans(
      this.prisma,
      tenantId,
      plan,
      validFrom,
      today,
    );
    if (!dto.dryRun) {
      await writeBulkRate(
        this.prisma,
        tenantId,
        plan,
        validFrom,
        today,
        this.tenantContext.getAuthenticatedUser()?.userId,
      );
    }
    return {
      count,
      changedCount: plan.operations.length,
      skippedFixedPriceCount: count - operations.length,
      categoryCount: plan.categories.length,
      plannedCount,
      validFrom,
      standardRate: plan.standardRate,
      groups: plan.groups,
      applied: !dto.dryRun,
    };
  }

  private async findRatedCategories(
    tenantId: string,
    dto: BulkLaborOperationRateDto,
    operations: { category_id: string | null }[],
  ) {
    if (!dto.includeCategories) return [];
    const rows = await this.prisma.laborCategory.findMany({
      where: {
        tenant_id: tenantId,
        is_active: true,
        default_hourly_rate: { not: null },
        ...bulkCategoryWhere(dto, operations),
      },
      select: { id: true, default_hourly_rate: true },
    });
    return rows.flatMap(({ id, default_hourly_rate: rate }) =>
      rate === null ? [] : [{ id, rate }],
    );
  }

  async softDelete(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const operation = await this.prisma.laborOperation.findFirst({
      where: { id, tenant_id: tenantId },
    });

    if (!operation) {
      throw new NotFoundException(`Labor operation with ID "${id}" not found`);
    }

    const updateResult = await this.prisma.laborOperation.updateMany({
      where: { id, tenant_id: tenantId },
      data: { is_active: false },
    });

    if (updateResult.count === 0) {
      throw new NotFoundException(`Labor operation with ID "${id}" not found`);
    }

    return { id, isActive: false };
  }
}
