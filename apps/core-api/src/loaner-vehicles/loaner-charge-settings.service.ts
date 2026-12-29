import { Injectable } from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { LoanerChargeSettingsDto } from './dto/loaner-charge.dto.js';
import { loadLoanerChargeSettings } from './loaner-charge.helpers.js';
import { loanerNonTaxableGroupInvalidException } from './loaner.errors.js';

@Injectable()
export class LoanerChargeSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async get(): Promise<LoanerChargeSettingsDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const settings = await loadLoanerChargeSettings(this.prisma, tenantId);
    return {
      fuelPriceCentsPerLiter: settings.fuelPriceCentsPerLiter,
      fuelFlatFeeCents: settings.fuelFlatFeeCents,
      nonTaxableRevenueGroupId: settings.nonTaxableGroup?.id ?? null,
      taxTypes: settings.taxTypes,
    };
  }

  async update(dto: LoanerChargeSettingsDto): Promise<LoanerChargeSettingsDto> {
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertOwnAccount(tenantId, dto.nonTaxableRevenueGroupId);
    const data = {
      fuel_price_cents_per_liter: dto.fuelPriceCentsPerLiter,
      fuel_flat_fee_cents: dto.fuelFlatFeeCents,
      non_taxable_revenue_group_id: dto.nonTaxableRevenueGroupId,
      tax_types: { ...dto.taxTypes },
    };
    await this.prisma.loanerChargeSettings.upsert({
      where: { tenant_id: tenantId },
      create: { ...data, tenant_id: tenantId },
      update: data,
    });
    return this.get();
  }

  /** Non-taxable lines need their own account, apart from tax-free fee lines. */
  private async assertOwnAccount(tenantId: string, groupId: number | null) {
    if (groupId === null || groupId === undefined) return;
    const [group, settings] = await Promise.all([
      this.prisma.revenueGroup.findFirst({
        where: {
          tenant_id: tenantId,
          id: groupId,
          is_active: true,
          tax_rate: 0,
        },
        select: { id: true },
      }),
      this.prisma.financeSettings.findFirst({
        where: { tenant_id: tenantId },
        select: { default_revenue_group_fee_id: true },
      }),
    ]);
    if (!group || settings?.default_revenue_group_fee_id === groupId) {
      throw loanerNonTaxableGroupInvalidException();
    }
  }
}
