import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { MarginRoundingStrategy, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { toMarginRuleItems } from './margin-rule-items.js';
import { calculateRetail } from './retail-from-cost.util.js';
import { loadTaxRateResolver } from './margin-tax-rate.js';
import {
  RetailSuggestionQueryDto,
  RetailSuggestionResponseDto,
} from './dto/retail-suggestion.dto.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { assertTenantAdmin } from '../site/site.authorization.js';
import type { CreateMarginRuleDto } from './dto/create-margin-rule.dto.js';
import type { UpdateMarginRuleDto } from './dto/update-margin-rule.dto.js';
import {
  assertMarkupOrRrp,
  assertMarkupOrRrpOnUpdate,
  assertPriorityFree,
} from './margin-rule.validation.js';
import type { PreviewMarginRuleDto } from './dto/preview-margin-rule.dto.js';
import { MARGIN_RULE_ORDER } from './margin-rule.order.js';
import {
  type MarginRulePreviewResponseDto,
  type MarginRuleResponseDto,
  type PriceJumpThresholdResponseDto,
  type UpdatePriceJumpThresholdDto,
} from './dto/margin-rule-response.dto.js';

interface MarginRuleWithRelations {
  id: string;
  tenant_id: string;
  name: string;
  priority: number;
  brand_id: number | null;
  brand?: { id: number; name: string } | null;
  revenue_group_id: number | null;
  revenue_group?: { id: number; name: string } | null;
  cost_min: Prisma.Decimal | number | null;
  cost_max: Prisma.Decimal | number | null;
  markup_percent: Prisma.Decimal | number | null;
  use_supplier_rrp: boolean;
  rounding: MarginRoundingStrategy;
  is_active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/** Deactivated groups stay on existing rules but cannot be newly picked. */
function activeOnlyUnlessCurrent(
  requestedId: number,
  currentId: number | null,
): { is_active?: true } {
  return requestedId === currentId ? {} : { is_active: true };
}

@Injectable()
export class MarginRuleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async findAll(): Promise<MarginRuleResponseDto[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const rules = await this.prisma.marginRule.findMany({
      where: { tenant_id: tenantId },
      orderBy: MARGIN_RULE_ORDER,
      include: {
        brand: { select: { id: true, name: true } },
        revenue_group: { select: { id: true, name: true } },
      },
    });

    return rules.map((rule) => this.toResponseDto(rule));
  }

  async preview(
    dto: PreviewMarginRuleDto,
  ): Promise<MarginRulePreviewResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const rules = await this.prisma.marginRule.findMany({
      where: { tenant_id: tenantId, is_active: true },
      orderBy: MARGIN_RULE_ORDER,
    });
    const items = toMarginRuleItems(rules);
    const taxRate = (await loadTaxRateResolver(this.prisma, tenantId))(
      dto.revenue_group_id,
    );
    const calc = calculateRetail(dto.cost, dto.rrp, items, {
      brandId: dto.brand_id ?? null,
      revenueGroupId: dto.revenue_group_id ?? null,
      taxRatePercent: taxRate,
    });
    const matched = rules.find((rule) => rule.id === calc.rule?.id) ?? null;
    return {
      matched: matched != null,
      cost: calc.cost ?? dto.cost,
      rule_id: matched?.id ?? null,
      rule_name: matched?.name ?? null,
      basis: calc.basis,
      markup_percent:
        calc.basis === 'COST' ? (calc.rule?.markup_percent ?? 0) : null,
      raw_price: calc.rawPrice,
      raw_price_gross: calc.rawGross,
      tax_rate: taxRate,
      rounding: calc.rule?.rounding ?? null,
      retail_price: calc.retail,
      retail_price_gross: calc.retailGross,
    };
  }

  /** Retail price suggested by the first matching active rule; same engine as the supplier import. */
  async suggestRetail(
    query: RetailSuggestionQueryDto,
  ): Promise<RetailSuggestionResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const rules = await this.prisma.marginRule.findMany({
      where: { tenant_id: tenantId, is_active: true },
      orderBy: MARGIN_RULE_ORDER,
    });
    const items = toMarginRuleItems(rules);
    const context = await this.suggestionContext(query, tenantId);
    const taxRateFor = await loadTaxRateResolver(this.prisma, tenantId);
    const calc = calculateRetail(query.cost_price, null, items, {
      ...context,
      taxRatePercent: taxRateFor(context.revenueGroupId),
    });
    const ruleName =
      rules.find((rule) => rule.id === calc.rule?.id)?.name ?? null;
    return {
      retail_price: calc.retail,
      rule_name: calc.retail === null ? null : ruleName,
    };
  }

  /** Brand and revenue group for the rule match: explicit query values win, else the tenant's item. */
  private async suggestionContext(
    query: RetailSuggestionQueryDto,
    tenantId: string,
  ): Promise<{ brandId: number | null; revenueGroupId: number | null }> {
    const item = query.item_id
      ? await this.prisma.catalogItem.findFirst({
          where: { id: query.item_id, tenant_id: tenantId },
          select: { brand_id: true, revenue_group_id: true },
        })
      : null;
    return {
      brandId: query.brand_id ?? item?.brand_id ?? null,
      revenueGroupId: query.revenue_group_id ?? item?.revenue_group_id ?? null,
    };
  }

  async create(dto: CreateMarginRuleDto): Promise<MarginRuleResponseDto> {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();

    if (
      dto.cost_min != null &&
      dto.cost_max != null &&
      dto.cost_min >= dto.cost_max
    ) {
      throw new BadRequestException('cost_min must be less than cost_max');
    }

    assertMarkupOrRrp(dto.markup_percent, dto.use_supplier_rrp ?? false);
    await this.assertPriorityUnique(tenantId, dto.priority ?? 0);

    if (dto.brand_id != null) {
      const brand = await this.prisma.brand.findFirst({
        where: { id: dto.brand_id, tenant_id: tenantId },
        select: { id: true },
      });
      if (!brand) {
        throw new BadRequestException(
          `Brand with ID ${dto.brand_id} not found or belongs to another tenant`,
        );
      }
    }

    if (dto.revenue_group_id != null) {
      const revenueGroup = await this.prisma.revenueGroup.findFirst({
        where: {
          id: dto.revenue_group_id,
          tenant_id: tenantId,
          is_active: true,
        },
        select: { id: true },
      });
      if (!revenueGroup) {
        throw new BadRequestException(
          `Revenue group with ID ${dto.revenue_group_id} not found or belongs to another tenant`,
        );
      }
    }

    const created = await this.prisma.marginRule.create({
      data: {
        tenant_id: tenantId,
        name: dto.name,
        priority: dto.priority ?? 0,
        brand_id: dto.brand_id ?? null,
        revenue_group_id: dto.revenue_group_id ?? null,
        cost_min:
          dto.cost_min != null ? new Prisma.Decimal(dto.cost_min) : null,
        cost_max:
          dto.cost_max != null ? new Prisma.Decimal(dto.cost_max) : null,
        markup_percent:
          dto.markup_percent != null
            ? new Prisma.Decimal(dto.markup_percent)
            : null,
        use_supplier_rrp: dto.use_supplier_rrp ?? false,
        rounding: dto.rounding ?? MarginRoundingStrategy.NONE,
        is_active: dto.is_active ?? true,
      },
      include: {
        brand: { select: { id: true, name: true } },
        revenue_group: { select: { id: true, name: true } },
      },
    });

    return this.toResponseDto(created);
  }

  async update(
    id: string,
    dto: UpdateMarginRuleDto,
  ): Promise<MarginRuleResponseDto> {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();

    const existing = await this.prisma.marginRule.findFirst({
      where: { id, tenant_id: tenantId },
    });

    if (!existing) {
      throw new NotFoundException(`Margin rule with ID ${id} not found`);
    }

    if (dto.brand_id !== undefined && dto.brand_id !== null) {
      const brand = await this.prisma.brand.findFirst({
        where: { id: dto.brand_id, tenant_id: tenantId },
        select: { id: true },
      });
      if (!brand) {
        throw new BadRequestException(
          `Brand with ID ${dto.brand_id} not found or belongs to another tenant`,
        );
      }
    }

    if (dto.revenue_group_id !== undefined && dto.revenue_group_id !== null) {
      const revenueGroup = await this.prisma.revenueGroup.findFirst({
        where: {
          id: dto.revenue_group_id,
          tenant_id: tenantId,
          ...activeOnlyUnlessCurrent(
            dto.revenue_group_id,
            existing.revenue_group_id,
          ),
        },
        select: { id: true },
      });
      if (!revenueGroup) {
        throw new BadRequestException(
          `Revenue group with ID ${dto.revenue_group_id} not found or belongs to another tenant`,
        );
      }
    }

    const finalCostMin =
      dto.cost_min !== undefined
        ? dto.cost_min
        : existing.cost_min != null
          ? Number(existing.cost_min)
          : null;
    const finalCostMax =
      dto.cost_max !== undefined
        ? dto.cost_max
        : existing.cost_max != null
          ? Number(existing.cost_max)
          : null;

    if (
      finalCostMin != null &&
      finalCostMax != null &&
      finalCostMin >= finalCostMax
    ) {
      throw new BadRequestException('cost_min must be less than cost_max');
    }

    assertMarkupOrRrpOnUpdate(dto, existing);
    if (dto.priority !== undefined && dto.priority !== existing.priority) {
      await this.assertPriorityUnique(tenantId, dto.priority, id);
    }

    const updated = await this.prisma.marginRule.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
        ...(dto.brand_id !== undefined ? { brand_id: dto.brand_id } : {}),
        ...(dto.revenue_group_id !== undefined
          ? { revenue_group_id: dto.revenue_group_id }
          : {}),
        ...(dto.cost_min !== undefined
          ? {
              cost_min:
                dto.cost_min != null ? new Prisma.Decimal(dto.cost_min) : null,
            }
          : {}),
        ...(dto.cost_max !== undefined
          ? {
              cost_max:
                dto.cost_max != null ? new Prisma.Decimal(dto.cost_max) : null,
            }
          : {}),
        ...(dto.markup_percent !== undefined
          ? {
              markup_percent:
                dto.markup_percent != null
                  ? new Prisma.Decimal(dto.markup_percent)
                  : null,
            }
          : {}),
        ...(dto.use_supplier_rrp !== undefined
          ? { use_supplier_rrp: dto.use_supplier_rrp }
          : {}),
        ...(dto.rounding !== undefined ? { rounding: dto.rounding } : {}),
        ...(dto.is_active !== undefined ? { is_active: dto.is_active } : {}),
      },
      include: {
        brand: { select: { id: true, name: true } },
        revenue_group: { select: { id: true, name: true } },
      },
    });

    return this.toResponseDto(updated);
  }

  async delete(id: string): Promise<{ success: boolean }> {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();

    const deleteResult = await this.prisma.marginRule.deleteMany({
      where: { id, tenant_id: tenantId },
    });

    if (deleteResult.count === 0) {
      throw new NotFoundException(`Margin rule with ID ${id} not found`);
    }

    return { success: true };
  }

  async getThreshold(): Promise<PriceJumpThresholdResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const settings = await this.prisma.financeSettings.findFirst({
      where: { tenant_id: tenantId },
      select: { price_jump_threshold_percent: true },
    });

    const val =
      settings?.price_jump_threshold_percent != null
        ? Number(settings.price_jump_threshold_percent)
        : 20;

    return {
      price_jump_threshold_percent: val,
      threshold_percent: val,
    };
  }

  async updateThreshold(
    dto: UpdatePriceJumpThresholdDto,
  ): Promise<PriceJumpThresholdResponseDto> {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();

    const threshold = dto.price_jump_threshold_percent ?? dto.threshold_percent;

    if (
      threshold === undefined ||
      threshold === null ||
      Number.isNaN(threshold) ||
      threshold < 0
    ) {
      throw new BadRequestException(
        'A valid non-negative price jump threshold percentage is required.',
      );
    }

    const settings = await this.prisma.financeSettings.upsert({
      where: { tenant_id: tenantId },
      update: {
        price_jump_threshold_percent: new Prisma.Decimal(threshold),
      },
      create: {
        tenant_id: tenantId,
        fiscal_year_start_month: 1,
        lock_date: null,
        next_invoice_number: 1,
        invoice_prefix: 'RE-{YYYY}-',
        next_sales_order_number: 1001,
        sales_order_prefix: 'SO-{YYYY}-',
        next_workshop_order_number: 1,
        workshop_order_prefix: 'WO-{YYYY}-',
        price_jump_threshold_percent: new Prisma.Decimal(threshold),
      },
    });

    const val =
      settings.price_jump_threshold_percent != null
        ? Number(settings.price_jump_threshold_percent)
        : Number(threshold);

    return {
      price_jump_threshold_percent: val,
      threshold_percent: val,
    };
  }

  private async assertPriorityUnique(
    tenantId: string,
    priority: number,
    excludeId?: string,
  ): Promise<void> {
    const clash = await this.prisma.marginRule.findFirst({
      where: {
        tenant_id: tenantId,
        priority,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });
    assertPriorityFree(clash != null);
  }

  private toResponseDto(rule: MarginRuleWithRelations): MarginRuleResponseDto {
    return {
      id: rule.id,
      tenant_id: rule.tenant_id,
      name: rule.name,
      priority: rule.priority,
      brand_id: rule.brand_id,
      brand: rule.brand ? { id: rule.brand.id, name: rule.brand.name } : null,
      revenue_group_id: rule.revenue_group_id,
      revenue_group: rule.revenue_group
        ? { id: rule.revenue_group.id, name: rule.revenue_group.name }
        : null,
      cost_min: rule.cost_min != null ? Number(rule.cost_min) : null,
      cost_max: rule.cost_max != null ? Number(rule.cost_max) : null,
      markup_percent:
        rule.markup_percent != null ? Number(rule.markup_percent) : null,
      use_supplier_rrp: rule.use_supplier_rrp,
      rounding: rule.rounding,
      is_active: rule.is_active,
      createdAt: rule.createdAt,
      updatedAt: rule.updatedAt,
    };
  }
}
