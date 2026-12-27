import { Injectable, NotFoundException } from '@nestjs/common';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type {
  SaveSupplierReturnRuleDto,
  SupplierReturnRuleDto,
} from '../dto/supplier-return.dto.js';

/** Return days and usual deduction per supplier and brand (AUT-3298). */
@Injectable()
export class SupplierReturnRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async list(vendorId: string): Promise<SupplierReturnRuleDto[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const rows = await this.prisma.supplierReturnRule.findMany({
      where: { tenant_id: tenantId, vendor_id: vendorId },
      include: { brand: { select: { name: true } } },
      orderBy: { brand_id: { sort: 'asc', nulls: 'first' } },
    });
    return rows.map((row) => ({
      id: row.id,
      brandId: row.brand_id,
      brandName: row.brand?.name ?? null,
      returnDays: row.return_days,
      deductionPercent: row.deduction_percent.toNumber(),
    }));
  }

  async save(dto: SaveSupplierReturnRuleDto): Promise<SupplierReturnRuleDto[]> {
    const tenantId = await this.tenantContext.getTenantId();
    await this.prisma.$transaction(async (tx) => {
      const vendor = await tx.vendor.findFirst({
        where: { id: dto.vendorId, tenant_id: tenantId },
        select: { id: true },
      });
      if (!vendor) throw new NotFoundException('Vendor not found');
      const brandId = dto.brandId ?? null;
      if (brandId !== null) {
        const brand = await tx.brand.findFirst({
          where: { id: brandId, tenant_id: tenantId },
          select: { id: true },
        });
        if (!brand) throw new NotFoundException('Brand not found');
      }
      const data = {
        return_days: dto.returnDays ?? null,
        deduction_percent: dto.deductionPercent,
      };
      const existing = await tx.supplierReturnRule.findFirst({
        where: {
          tenant_id: tenantId,
          vendor_id: dto.vendorId,
          brand_id: brandId,
        },
        select: { id: true },
      });
      if (existing) {
        await tx.supplierReturnRule.updateMany({
          where: { id: existing.id, tenant_id: tenantId },
          data,
        });
        return;
      }
      await tx.supplierReturnRule.create({
        data: {
          tenant_id: tenantId,
          vendor_id: dto.vendorId,
          brand_id: brandId,
          ...data,
        },
      });
    });
    return this.list(dto.vendorId);
  }

  async remove(id: string): Promise<void> {
    const tenantId = await this.tenantContext.getTenantId();
    const result = await this.prisma.supplierReturnRule.deleteMany({
      where: { id, tenant_id: tenantId },
    });
    if (result.count !== 1) throw new NotFoundException('Rule not found');
  }
}
