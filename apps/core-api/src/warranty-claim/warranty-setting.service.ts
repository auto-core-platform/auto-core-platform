import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  WarrantyBrandConfigDto,
  WarrantyBrandSettingResponseDto,
} from './dto/warranty-setting.dto.js';
import type { WarrantyBrandConfig } from './warranty-field.catalog.js';

/** AUT-4583: which claim fields each brand's manufacturer wants. Gated by the finance settings permissions. */
@Injectable()
export class WarrantySettingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async list(): Promise<{ data: WarrantyBrandSettingResponseDto[] }> {
    const tenantId = await this.tenantContext.getTenantId();
    const rows = await this.prisma.warrantyBrandSetting.findMany({
      where: { tenant_id: tenantId },
      include: { brand: { select: { name: true } } },
      orderBy: { brand: { name: 'asc' } },
    });
    return {
      data: rows.map((row) => ({
        brandId: row.brand_id,
        brandName: row.brand.name,
        config: row.config as unknown as WarrantyBrandConfig,
      })),
    };
  }

  async save(
    brandId: number,
    config: WarrantyBrandConfigDto,
  ): Promise<WarrantyBrandSettingResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const brand = await this.prisma.brand.findFirst({
      where: { id: brandId, tenant_id: tenantId },
      select: { name: true },
    });
    if (!brand) throw new NotFoundException(`Brand ${brandId} not found`);
    // Through JSON, so class instances and absent options are stored as plain values.
    const stored = JSON.parse(JSON.stringify(config)) as Prisma.InputJsonValue;
    await this.prisma.warrantyBrandSetting.upsert({
      where: {
        tenant_id_brand_id: { tenant_id: tenantId, brand_id: brandId },
      },
      create: { tenant_id: tenantId, brand_id: brandId, config: stored },
      update: { config: stored },
    });
    return { brandId, brandName: brand.name, config };
  }

  async remove(brandId: number): Promise<void> {
    const tenantId = await this.tenantContext.getTenantId();
    const result = await this.prisma.warrantyBrandSetting.deleteMany({
      where: { tenant_id: tenantId, brand_id: brandId },
    });
    if (result.count === 0) {
      throw new NotFoundException(`No warranty setting for brand ${brandId}`);
    }
  }
}
