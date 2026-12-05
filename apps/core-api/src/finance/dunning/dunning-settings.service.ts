import { Injectable } from '@nestjs/common';
import type { DunningLevel, Prisma } from '@prisma/client';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { assertTenantAdmin } from '../../site/site.authorization.js';
import {
  DEFAULT_DUNNING_LEVELS,
  MAX_DUNNING_LEVEL,
} from './dunning.constants.js';
import type {
  DunningLevelInputDto,
  DunningSettingsResponseDto,
  UpdateDunningSettingsDto,
} from './dto/dunning-settings.dto.js';
import { mapDunningSettings } from './dunning-settings.mapper.js';
import { validateDunningLevels } from './dunning-settings.validation.js';

function toLevelData(entry: DunningLevelInputDto) {
  const privateFee = entry.fee_amount_private ?? null;
  return {
    days_after_due: entry.days_after_due,
    payment_deadline_days: entry.payment_deadline_days,
    min_amount: entry.min_amount,
    fee_amount_private: privateFee,
    postage_amount_private: entry.postage_amount_private ?? null,
    consumer_fee_agb_confirmed:
      (privateFee ?? 0) > 0 && entry.consumer_fee_agb_confirmed === true,
    fee_amount_company: entry.fee_amount_company ?? null,
    text_de: entry.text_de,
    text_en: entry.text_en,
  };
}

@Injectable()
export class DunningSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async getSettings(): Promise<DunningSettingsResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const { b2bFlatFeeEnabled, levels } = await this.loadOrSeed(tenantId);
    return mapDunningSettings(b2bFlatFeeEnabled, levels);
  }

  async updateSettings(
    dto: UpdateDunningSettingsDto,
  ): Promise<DunningSettingsResponseDto> {
    assertTenantAdmin(this.tenantContext);
    const levels = validateDunningLevels(dto.levels);
    const tenantId = await this.tenantContext.getTenantId();

    await this.prisma.$transaction(async (tx) => {
      if (dto.b2b_flat_fee_enabled !== undefined) {
        await tx.financeSettings.update({
          where: { tenant_id: tenantId },
          data: { dunning_b2b_flat_fee_enabled: dto.b2b_flat_fee_enabled },
        });
      }
      for (const entry of levels) {
        const data = toLevelData(entry);
        await tx.dunningLevel.upsert({
          where: {
            tenant_id_level: { tenant_id: tenantId, level: entry.level },
          },
          update: data,
          create: { tenant_id: tenantId, level: entry.level, ...data },
        });
      }
      await tx.dunningLevel.deleteMany({
        where: {
          tenant_id: tenantId,
          level: {
            gt: levels[levels.length - 1].level,
            lte: MAX_DUNNING_LEVEL,
          },
        },
      });
    });

    return this.getSettings();
  }

  private async loadOrSeed(
    tenantId: string,
  ): Promise<{ b2bFlatFeeEnabled: boolean; levels: DunningLevel[] }> {
    const settings = await this.prisma.financeSettings.findFirst({
      where: { tenant_id: tenantId },
      select: { dunning_b2b_flat_fee_enabled: true },
    });
    let levels = await this.prisma.dunningLevel.findMany({
      where: { tenant_id: tenantId },
      orderBy: { level: 'asc' },
    });
    if (levels.length === 0) {
      levels = await this.seedDefaults(tenantId);
    }
    return {
      b2bFlatFeeEnabled: settings?.dunning_b2b_flat_fee_enabled ?? true,
      levels,
    };
  }

  /** Default levels: no fee ladder, all fees 0, postage empty (AUT-1073 Vorgaben 1-3). */
  private async seedDefaults(tenantId: string): Promise<DunningLevel[]> {
    const rows: Prisma.DunningLevelCreateManyInput[] =
      DEFAULT_DUNNING_LEVELS.map((entry) => ({
        tenant_id: tenantId,
        level: entry.level,
        days_after_due: entry.days_after_due,
        payment_deadline_days: entry.payment_deadline_days,
        min_amount: 0,
        fee_amount_private: 0,
        postage_amount_private: null,
        consumer_fee_agb_confirmed: false,
        fee_amount_company: 0,
        text_de: entry.text_de,
        text_en: entry.text_en,
      }));
    await this.prisma.dunningLevel.createMany({
      data: rows,
      skipDuplicates: true,
    });
    return this.prisma.dunningLevel.findMany({
      where: { tenant_id: tenantId },
      orderBy: { level: 'asc' },
    });
  }
}
