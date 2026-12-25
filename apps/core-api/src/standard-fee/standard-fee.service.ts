import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { allowedInvoiceTaxRates } from '../sales/helpers/invoice-item-validation.helpers.js';
import type {
  AvailableStandardFeeDto,
  CreateStandardFeeDto,
  StandardFeeResponseDto,
} from './dto/standard-fee.dto.js';
import {
  feeAtSite,
  readSiteSettings,
  readTriggers,
  type StandardFeeTrigger,
} from './standard-fee.types.js';

type StandardFeeRow = Prisma.StandardFeeGetPayload<object>;

function toResponse(fee: StandardFeeRow): StandardFeeResponseDto {
  return {
    id: fee.id,
    legalEntityId: fee.legal_entity_id,
    name: fee.name,
    netPrice: Number(fee.net_price),
    taxRate: Number(fee.tax_rate),
    revenueGroupId: fee.revenue_group_id,
    chargeBasis: fee.charge_basis,
    triggers: readTriggers(fee.triggers),
    siteSettings: readSiteSettings(fee.site_settings),
    isActive: fee.is_active,
  };
}

@Injectable()
export class StandardFeeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async list(legalEntityId: string): Promise<StandardFeeResponseDto[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const fees = await this.prisma.standardFee.findMany({
      where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
      orderBy: { name: 'asc' },
    });
    return fees.map(toResponse);
  }

  /** Active fees of the active site's company, with the price of the site. */
  async listAvailable(): Promise<AvailableStandardFeeDto[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const fees = await this.prisma.standardFee.findMany({
      where: {
        tenant_id: tenantId,
        is_active: true,
        legal_entity: { sites: { some: { id: siteId } } },
      },
      orderBy: { name: 'asc' },
    });
    return fees.flatMap((fee) => {
      const { netPrice, available } = feeAtSite(fee, siteId);
      return available
        ? [
            {
              id: fee.id,
              name: fee.name,
              netPrice: Number(netPrice),
              taxRate: Number(fee.tax_rate),
            },
          ]
        : [];
    });
  }

  async create(dto: CreateStandardFeeDto): Promise<StandardFeeResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const data = await this.validatedData(tenantId, dto);
    const fee = await this.prisma.standardFee.create({
      data: {
        ...data,
        tenant_id: tenantId,
        legal_entity_id: dto.legalEntityId,
      },
    });
    return toResponse(fee);
  }

  /** Replaces the fee. Lines already on orders keep their price, rate and name. */
  async update(
    id: string,
    dto: CreateStandardFeeDto,
  ): Promise<StandardFeeResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const where = {
      id,
      tenant_id: tenantId,
      legal_entity_id: dto.legalEntityId,
    };
    const data = await this.validatedData(tenantId, dto);
    const updated = await this.prisma.standardFee.updateMany({ where, data });
    const fee = await this.prisma.standardFee.findFirst({ where });
    if (updated.count !== 1 || !fee) {
      throw new NotFoundException(`Standard fee ${id} not found`);
    }
    return toResponse(fee);
  }

  private async validatedData(tenantId: string, dto: CreateStandardFeeDto) {
    const entity = await this.prisma.legalEntity.findFirst({
      where: { id: dto.legalEntityId, tenant_id: tenantId },
      select: { country_iso: true, sites: { select: { id: true } } },
    });
    if (!entity) {
      throw new NotFoundException('Legal entity not found');
    }
    if (!allowedInvoiceTaxRates(entity.country_iso).includes(dto.taxRate)) {
      throw new BadRequestException('taxRate is not a VAT rate of the country');
    }
    const name = dto.name.trim();
    if (!name) {
      throw new BadRequestException('name should not be empty');
    }
    await this.assertRevenueGroup(tenantId, dto.revenueGroupId);
    const siteSettings = knownSiteSettings(dto, entity.sites);
    const triggers = await Promise.all(
      (dto.triggers ?? []).map((trigger) =>
        this.resolveTrigger(tenantId, trigger),
      ),
    );
    return {
      name,
      net_price: new Prisma.Decimal(dto.netPrice),
      tax_rate: new Prisma.Decimal(dto.taxRate),
      revenue_group_id: dto.revenueGroupId ?? null,
      charge_basis: dto.chargeBasis,
      triggers,
      site_settings: siteSettings.map((setting) => ({
        siteId: setting.siteId,
        netPrice: setting.netPrice ?? null,
        disabled: setting.disabled,
      })),
      is_active: dto.isActive ?? true,
    };
  }

  private async assertRevenueGroup(tenantId: string, id?: number | null) {
    if (id == null) return;
    const group = await this.prisma.revenueGroup.findFirst({
      where: { id, tenant_id: tenantId },
      select: { id: true },
    });
    if (!group) throw new BadRequestException('Unknown revenueGroupId');
  }

  /** The trigger with the name of its target, which must exist in the tenant. */
  private async resolveTrigger(
    tenantId: string,
    trigger: Omit<StandardFeeTrigger, 'label'>,
  ): Promise<StandardFeeTrigger> {
    const label = await this.triggerLabel(
      tenantId,
      trigger.kind,
      trigger.refId,
    );
    if (label === null) {
      throw new BadRequestException(`Unknown trigger ${trigger.kind}`);
    }
    return { kind: trigger.kind, refId: trigger.refId, label };
  }

  private triggerLabel(
    tenantId: string,
    kind: StandardFeeTrigger['kind'],
    refId: string,
  ): Promise<string | null> {
    const where = { id: refId, tenant_id: tenantId };
    const readers: Record<
      StandardFeeTrigger['kind'],
      () => Promise<string | null>
    > = {
      LABOR_OPERATION: async () => {
        const row = await this.prisma.laborOperation.findFirst({
          where,
          select: { code: true, description: true },
        });
        return row ? `${row.code} ${row.description}` : null;
      },
      LABOR_CATEGORY: async () => {
        const row = await this.prisma.laborCategory.findFirst({
          where,
          select: { name: true },
        });
        return row?.name ?? null;
      },
      PART: async () => {
        const row = await this.prisma.catalogItem.findFirst({
          where,
          select: { sku: true, name: true },
        });
        return row ? `${row.sku} ${row.name}` : null;
      },
      PART_REVENUE_GROUP: () => this.revenueGroupName(tenantId, refId),
    };
    return readers[kind]();
  }

  private async revenueGroupName(tenantId: string, refId: string) {
    const id = Number(refId);
    if (!Number.isInteger(id)) return null;
    const row = await this.prisma.revenueGroup.findFirst({
      where: { id, tenant_id: tenantId },
      select: { name: true },
    });
    return row?.name ?? null;
  }
}

/** The site overrides of the request; every one must name a site of the company. */
function knownSiteSettings(dto: CreateStandardFeeDto, sites: { id: string }[]) {
  const siteIds = new Set(sites.map((site) => site.id));
  const settings = dto.siteSettings ?? [];
  if (settings.some((setting) => !siteIds.has(setting.siteId))) {
    throw new BadRequestException('Unknown site of this company');
  }
  return settings;
}
