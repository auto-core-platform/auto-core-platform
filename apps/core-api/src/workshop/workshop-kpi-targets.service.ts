import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type {
  UpdateWorkshopKpiTargetsDto,
  WorkshopKpiTargetsResponseDto,
} from './dto/workshop-kpi-targets.dto.js';
import {
  WORKSHOP_KPI_TARGET_INVALID_CODE,
  WORKSHOP_KPI_TARGET_MAX,
  WORKSHOP_KPI_TARGET_MIN,
  WORKSHOP_KPI_TARGET_SITE_NOT_FOUND_CODE,
} from './workshop-kpi-targets.constants.js';

/** Validates one target: absent/null stay as they are, a value must be a number between 1 and 200 with at most 2 decimals. */
export function parseKpiTarget(value: unknown): number | null | undefined {
  if (value === undefined || value === null) return value;
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < WORKSHOP_KPI_TARGET_MIN ||
    value > WORKSHOP_KPI_TARGET_MAX ||
    Math.round(value * 100) / 100 !== value
  ) {
    throw new BadRequestException({
      code: WORKSHOP_KPI_TARGET_INVALID_CODE,
      message: `A KPI target must be between ${WORKSHOP_KPI_TARGET_MIN} and ${WORKSHOP_KPI_TARGET_MAX} percent with at most 2 decimals.`,
    });
  }
  return value;
}

const toText = (value: Prisma.Decimal | null | undefined) =>
  value == null ? null : value.toFixed(2);

@Injectable()
export class WorkshopKpiTargetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async getTargets(siteId: string): Promise<WorkshopKpiTargetsResponseDto> {
    const tenantId = await this.assertSite(siteId);
    return this.read(tenantId, siteId);
  }

  async updateTargets(
    siteId: string,
    dto: UpdateWorkshopKpiTargetsDto,
  ): Promise<WorkshopKpiTargetsResponseDto> {
    const utilisation = parseKpiTarget(dto.utilisationTargetPercent);
    const productivity = parseKpiTarget(dto.productivityTargetPercent);
    const tenantId = await this.assertSite(siteId);
    const data = {
      ...(utilisation !== undefined && {
        utilisation_target_percent: utilisation,
      }),
      ...(productivity !== undefined && {
        productivity_target_percent: productivity,
      }),
    };
    await this.prisma.workshopKpiTarget.upsert({
      where: { tenant_id_site_id: { tenant_id: tenantId, site_id: siteId } },
      create: { tenant_id: tenantId, site_id: siteId, ...data },
      update: data,
    });
    return this.read(tenantId, siteId);
  }

  private async read(
    tenantId: string,
    siteId: string,
  ): Promise<WorkshopKpiTargetsResponseDto> {
    const row = await this.prisma.workshopKpiTarget.findFirst({
      where: { tenant_id: tenantId, site_id: siteId },
      select: {
        utilisation_target_percent: true,
        productivity_target_percent: true,
      },
    });
    return {
      siteId,
      utilisationTargetPercent: toText(row?.utilisation_target_percent),
      productivityTargetPercent: toText(row?.productivity_target_percent),
    };
  }

  private async assertSite(siteId: string): Promise<string> {
    const tenantId = await this.tenantContext.getTenantId();
    const authorized = await this.siteContext.listAuthorizedSiteIds();
    const site = authorized.includes(siteId)
      ? await this.prisma.site.findFirst({
          where: { id: siteId, tenant_id: tenantId, is_active: true },
          select: { id: true },
        })
      : null;
    if (!site) {
      throw new NotFoundException({
        code: WORKSHOP_KPI_TARGET_SITE_NOT_FOUND_CODE,
        message: 'Workshop KPI target site not found',
      });
    }
    return tenantId;
  }
}
