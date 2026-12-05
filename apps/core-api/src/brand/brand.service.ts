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
    page?: number;
    limit?: number;
  }): Promise<PaginatedResult<Brand>> {
    const tenantId = await this.tenantContext.getTenantId();
    const where = {
      tenant_id: tenantId,
      ...(filters?.isVehicleMake !== undefined && {
        isVehicleMake: filters.isVehicleMake,
      }),
      ...(filters?.isPartManufacturer !== undefined && {
        isPartManufacturer: filters.isPartManufacturer,
      }),
    };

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

    try {
      return await this.getBrandRepository().create({
        ...createBrandDto,
        normalized_name: this.normalizeBrandName(createBrandDto.name),
        tenant_id: tenantId,
      });
    } catch (error) {
      if (error instanceof ConflictError) {
        throw new ConflictException(
          `Brand with name "${createBrandDto.name}" already exists`,
        );
      }
      throw error;
    }
  }

  async update(
    brandId: number,
    updateBrandDto: UpdateBrandDto,
  ): Promise<Brand> {
    await this.findOne(brandId);
    await this.validateUpdateFlags(brandId, updateBrandDto);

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
        throw new ConflictException(`Brand with name already exists`);
      }
      throw error;
    }
  }

  async remove(brandId: number): Promise<Brand> {
    await this.findOne(brandId);
    await this.ensureNoDependencies(brandId);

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
  private async ensureNoDependencies(brandId: number): Promise<void> {
    const tenantId = await this.tenantContext.getTenantId();
    const catalogItemsCount = await this.prisma.catalogItem.count({
      where: { brand_id: brandId, tenant_id: tenantId },
    });

    if (catalogItemsCount > 0) {
      throw new ConflictException(
        `Cannot delete brand with ${catalogItemsCount} catalog items linked`,
      );
    }

    const vendorsCount = await this.prisma.vendor.count({
      where: {
        tenant_id: tenantId,
        supportedBrands: {
          some: { id: brandId },
        },
      },
    });

    if (vendorsCount > 0) {
      throw new ConflictException(
        `Cannot delete brand with ${vendorsCount} vendors linked`,
      );
    }
    const referenceCounts: ReadonlyArray<[string, Promise<number>]> = [
      [
        'margin rules',
        this.prisma.marginRule.count({
          where: { brand_id: brandId, tenant_id: tenantId },
        }),
      ],
      [
        'labor operations',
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
        'vehicle make aliases',
        this.prisma.vehicleMakeAlias.count({
          where: { brand_id: brandId, tenant_id: tenantId },
        }),
      ],
      [
        'OEM concern assignments',
        this.prisma.catalogOemConcernMake.count({
          where: { brand_id: brandId, tenant_id: tenantId },
        }),
      ],
      [
        'parts requisitions',
        this.prisma.partsRequisition.count({
          where: { vehicle_make_brand_id: brandId, tenant_id: tenantId },
        }),
      ],
    ];
    const counts = await Promise.all(referenceCounts.map(([, c]) => c));
    const blocked = referenceCounts.findIndex((_, i) => counts[i] > 0);
    if (blocked >= 0) {
      throw new ConflictException(
        `Cannot delete brand with ${counts[blocked]} ${referenceCounts[blocked][0]} linked`,
      );
    }
  }
}
