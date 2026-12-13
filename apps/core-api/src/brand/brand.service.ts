import {
  Inject,
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Brand } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateBrandDto, UpdateBrandDto } from './dto/brand.dto.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  PrismaRepository,
  PaginatedResult,
} from '../common/repositories/prisma-repository.js';
import {
  ConflictError,
  NotFoundError,
} from '../common/errors/application-errors.js';
import { normalizeVehicleMakeAlias } from '../catalog/vehicle-make-alias.util.js';
import { moveBrandReferences } from './brand-merge.helpers.js';

export const BRAND_NAME_EXISTS_CODE = 'BRAND_NAME_EXISTS';

/** Wire code per kind of record that blocks deleting a brand (AUT-2149). */
export const BRAND_IN_USE_CODES = {
  catalogItems: 'BRAND_IN_USE_CATALOG_ITEMS',
  vendors: 'BRAND_IN_USE_VENDORS',
  marginRules: 'BRAND_IN_USE_MARGIN_RULES',
  laborOperations: 'BRAND_IN_USE_LABOR_OPERATIONS',
  vehicles: 'BRAND_IN_USE_VEHICLES',
  makeAliases: 'BRAND_IN_USE_MAKE_ALIASES',
  oemConcerns: 'BRAND_IN_USE_OEM_CONCERNS',
  partsRequisitions: 'BRAND_IN_USE_PARTS_REQUISITIONS',
} as const;

function brandNameExists(existingName: string): ConflictException {
  return new ConflictException({
    code: BRAND_NAME_EXISTS_CODE,
    message: `Brand with name "${existingName}" already exists`,
    existingName,
  });
}

function brandInUse(
  kind: keyof typeof BRAND_IN_USE_CODES,
  brandName: string,
  count: number,
): ConflictException {
  return new ConflictException({
    code: BRAND_IN_USE_CODES[kind],
    message: `Cannot delete brand with ${count} ${kind} linked`,
    brandName,
    count: String(count),
  });
}

interface BrandListFilters {
  isVehicleMake?: boolean;
  isPartManufacturer?: boolean;
  includeInactive?: boolean;
}

/** Pickers see active brands only; the settings list asks for all (AUT-2150). */
function buildBrandWhere(tenantId: string, filters?: BrandListFilters) {
  return {
    tenant_id: tenantId,
    ...(filters?.includeInactive ? {} : { isActive: true }),
    ...(filters?.isVehicleMake !== undefined && {
      isVehicleMake: filters.isVehicleMake,
    }),
    ...(filters?.isPartManufacturer !== undefined && {
      isPartManufacturer: filters.isPartManufacturer,
    }),
  };
}

@Injectable()
export class BrandService {
  private brandRepository?: PrismaRepository<Brand>;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
  ) {}

  private getBrandRepository(): PrismaRepository<Brand> {
    if (!this.brandRepository) {
      this.brandRepository = new PrismaRepository<Brand>(this.prisma.brand);
    }

    return this.brandRepository;
  }

  async findAll(filters?: {
    isVehicleMake?: boolean;
    isPartManufacturer?: boolean;
    /** Settings list only; pickers get active brands (AUT-2150). */
    includeInactive?: boolean;
    page?: number;
    limit?: number;
  }): Promise<PaginatedResult<Brand>> {
    const tenantId = await this.tenantContext.getTenantId();
    const where = buildBrandWhere(tenantId, filters);

    // When page/limit are explicitly provided, return standard paginated result
    if (filters?.page !== undefined || filters?.limit !== undefined) {
      return this.getBrandRepository().findManyPaginated({
        where,
        orderBy: { name: 'asc' },
        page: filters.page,
        limit: filters.limit,
      });
    }

    // Non-paginated: fetch all via repository, wrap in standard shape
    const brands = await this.getBrandRepository().findMany({
      where,
      orderBy: { name: 'asc' },
    });

    return {
      data: brands,
      meta: {
        total: brands.length,
        page: 1,
        limit: brands.length,
        totalPages: 1,
      },
    };
  }

  async findOne(brandId: number): Promise<Brand> {
    const tenantId = await this.tenantContext.getTenantId();
    const brand = await this.prisma.brand.findFirst({
      where: { id: brandId, tenant_id: tenantId },
    });

    if (!brand) {
      throw new NotFoundException(`Brand with ID ${brandId} not found`);
    }

    return brand;
  }

  private normalizeBrandName(name: string): string {
    const normalized = normalizeVehicleMakeAlias(name);
    if (normalized === '') {
      throw new BadRequestException(
        'Brand name must contain at least one letter or digit',
      );
    }
    return normalized;
  }

  async create(createBrandDto: CreateBrandDto): Promise<Brand> {
    const tenantId = await this.tenantContext.getTenantId();
    this.validateBrandTypes(
      createBrandDto.isVehicleMake,
      createBrandDto.isPartManufacturer,
    );

    const normalizedName = this.normalizeBrandName(createBrandDto.name);
    await this.assertNameFree(tenantId, normalizedName);

    try {
      return await this.getBrandRepository().create({
        ...createBrandDto,
        normalized_name: normalizedName,
        tenant_id: tenantId,
      });
    } catch (error) {
      if (error instanceof ConflictError) {
        // A parallel save won the race: name the brand that now holds the name.
        await this.assertNameFree(tenantId, normalizedName);
        throw brandNameExists(createBrandDto.name);
      }
      throw error;
    }
  }

  async update(
    brandId: number,
    updateBrandDto: UpdateBrandDto,
  ): Promise<Brand> {
    const tenantId = await this.tenantContext.getTenantId();
    await this.findOne(brandId);
    await this.validateUpdateFlags(brandId, updateBrandDto);
    if (updateBrandDto.name !== undefined) {
      await this.assertNameFree(
        tenantId,
        this.normalizeBrandName(updateBrandDto.name),
        brandId,
      );
    }

    try {
      return await this.getBrandRepository().update(brandId, {
        ...updateBrandDto,
        ...(updateBrandDto.name !== undefined
          ? { normalized_name: this.normalizeBrandName(updateBrandDto.name) }
          : {}),
      });
    } catch (error) {
      if (error instanceof NotFoundError) {
        throw new NotFoundException(`Brand with ID ${brandId} not found`);
      }
      if (error instanceof ConflictError) {
        if (updateBrandDto.name !== undefined) {
          await this.assertNameFree(
            tenantId,
            this.normalizeBrandName(updateBrandDto.name),
            brandId,
          );
        }
        throw brandNameExists(updateBrandDto.name ?? '');
      }
      throw error;
    }
  }

  /**
   * Moves every link of `brandId` to `targetBrandId`, keeps the old name as a
   * make alias and deletes the old brand (AUT-2150). One transaction.
   */
  async merge(brandId: number, targetBrandId: number): Promise<Brand> {
    if (brandId === targetBrandId) {
      throw new BadRequestException('Cannot merge a brand into itself');
    }
    const tenantId = await this.tenantContext.getTenantId();
    const source = await this.findOne(brandId);
    const target = await this.findOne(targetBrandId);

    return this.prisma.$transaction(async (tx) => {
      await moveBrandReferences(tx, tenantId, source.id, target.id);
      await tx.brand.delete({ where: { id: source.id } });
      await tx.vehicleMakeAlias.upsert({
        where: {
          tenant_id_alias_normalized: {
            tenant_id: tenantId,
            alias_normalized: source.normalized_name,
          },
        },
        create: {
          tenant_id: tenantId,
          alias_normalized: source.normalized_name,
          brand_id: target.id,
        },
        update: { brand_id: target.id },
      });
      return tx.brand.update({
        where: { id: target.id },
        data: {
          isVehicleMake: target.isVehicleMake || source.isVehicleMake,
          isPartManufacturer:
            target.isPartManufacturer || source.isPartManufacturer,
        },
      });
    });
  }

  async remove(brandId: number): Promise<Brand> {
    const brand = await this.findOne(brandId);
    await this.ensureNoDependencies(brandId, brand.name);

    try {
      return await this.getBrandRepository().delete(brandId);
    } catch (error) {
      if (error instanceof NotFoundError) {
        throw new NotFoundException(`Brand with ID ${brandId} not found`);
      }
      if (error instanceof ConflictError) {
        throw new ConflictException(
          'Cannot delete brand because it is still referenced',
        );
      }
      throw error;
    }
  }

  /** Names the existing brand, so the form can say which one already uses the name. */
  private async assertNameFree(
    tenantId: string,
    normalizedName: string,
    exceptBrandId?: number,
  ): Promise<void> {
    const existing = await this.prisma.brand.findFirst({
      where: {
        tenant_id: tenantId,
        normalized_name: normalizedName,
        ...(exceptBrandId === undefined ? {} : { id: { not: exceptBrandId } }),
      },
      select: { name: true },
    });
    if (existing) {
      throw brandNameExists(existing.name);
    }
  }

  private validateBrandTypes(
    isVehicleMake?: boolean,
    isPartManufacturer?: boolean,
  ): void {
    if (!isVehicleMake && !isPartManufacturer) {
      throw new BadRequestException('Brand must be at least one type');
    }
  }

  private async validateUpdateFlags(
    brandId: number,
    updateBrandDto: UpdateBrandDto,
  ): Promise<void> {
    const isUpdatingFlags =
      updateBrandDto.isVehicleMake !== undefined ||
      updateBrandDto.isPartManufacturer !== undefined;

    if (!isUpdatingFlags) return;

    const currentBrand = await this.findOne(brandId);
    const nextIsVehicleMake =
      updateBrandDto.isVehicleMake ?? currentBrand.isVehicleMake;
    const nextIsPartManufacturer =
      updateBrandDto.isPartManufacturer ?? currentBrand.isPartManufacturer;

    this.validateBrandTypes(nextIsVehicleMake, nextIsPartManufacturer);
  }

  /**
   * Cross-entity dependency check. Uses raw PrismaService intentionally —
   * the repository pattern covers single-entity CRUD against one delegate;
   * cross-entity queries remain in the service layer.
   */
  private async ensureNoDependencies(
    brandId: number,
    brandName: string,
  ): Promise<void> {
    const tenantId = await this.tenantContext.getTenantId();
    const counts = this.countReferences(brandId, tenantId);
    const results = await Promise.all(counts.map(([, c]) => c));
    const blocked = results.findIndex((count) => count > 0);
    if (blocked >= 0) {
      throw brandInUse(counts[blocked][0], brandName, results[blocked]);
    }
  }

  private countReferences(
    brandId: number,
    tenantId: string,
  ): ReadonlyArray<[keyof typeof BRAND_IN_USE_CODES, Promise<number>]> {
    return [
      [
        'catalogItems',
        this.prisma.catalogItem.count({
          where: { brand_id: brandId, tenant_id: tenantId },
        }),
      ],
      [
        'vendors',
        this.prisma.vendor.count({
          where: {
            tenant_id: tenantId,
            supportedBrands: { some: { id: brandId } },
          },
        }),
      ],
      [
        'marginRules',
        this.prisma.marginRule.count({
          where: { brand_id: brandId, tenant_id: tenantId },
        }),
      ],
      [
        'laborOperations',
        this.prisma.laborOperation.count({
          where: { make_brand_id: brandId, tenant_id: tenantId },
        }),
      ],
      [
        'vehicles',
        this.prisma.vehicle.count({
          where: { make_brand_id: brandId, tenant_id: tenantId },
        }),
      ],
      [
        'makeAliases',
        this.prisma.vehicleMakeAlias.count({
          where: { brand_id: brandId, tenant_id: tenantId },
        }),
      ],
      [
        'oemConcerns',
        this.prisma.catalogOemConcernMake.count({
          where: { brand_id: brandId, tenant_id: tenantId },
        }),
      ],
      [
        'partsRequisitions',
        this.prisma.partsRequisition.count({
          where: { vehicle_make_brand_id: brandId, tenant_id: tenantId },
        }),
      ],
    ];
  }
}
