import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { toIsoDate } from '../labor/labor-price-group-rate.helpers.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type {
  PreviewPartsPriceDto,
  PreviewPartsPriceResponseDto,
  ResolvedPartsPriceDto,
  ResolvePartsPricesDto,
  ResolvePartsPricesResponseDto,
} from './dto/parts-price.dto.js';
import type {
  CreateNamedCodeDto,
  CreatePriceGroupDto,
  NamedCodeResponseDto,
  PriceGroupResponseDto,
  PriceListResponseDto,
  PriceRuleDto,
  UpdateNamedCodeDto,
  UpdatePriceGroupDto,
} from './dto/price-group.dto.js';
import {
  loadPriceGroup,
  loadParts,
  priceParts,
  pricingDay,
} from './parts-pricing.load.js';
import {
  resolvePartsPrice,
  type ResolvedPartsPrice,
} from './resolve-parts-price.js';
import { assertRulesValid, findOverlaps } from './rule-checks.js';
import { orderPayerOf } from '../invoices/payer/order-payer.js';

export function toPriceResponse(
  id: string,
  price: ResolvedPartsPrice,
): ResolvedPartsPriceDto {
  return {
    catalog_item_id: id,
    unit_price: price.unitPrice.toFixed(2),
    discount_percent: price.discountPercent.toString(),
    price_source: price.source,
    price_group_code: price.groupCode,
    price_rule_id: price.ruleId,
    rule_name: price.ruleName,
    below_cost: price.belowCost,
    no_price: price.noPrice,
  };
}

const GROUP_INCLUDE = {
  rules: {
    where: { is_active: true },
    orderBy: { sequence: 'asc' as const },
  },
  _count: { select: { customers: true } },
};

type StoredGroup = Prisma.PartsPriceGroupGetPayload<{
  include: typeof GROUP_INCLUDE;
}>;

const day = (value: Date | null) => (value ? toIsoDate(value) : null);

function toRuleDto(rule: StoredGroup['rules'][number]): PriceRuleDto {
  return {
    id: rule.id,
    sequence: rule.sequence,
    name: rule.name,
    brand_id: rule.brand_id,
    parts_group_id: rule.parts_group_id,
    revenue_group_id: rule.revenue_group_id,
    range_basis: rule.range_basis,
    range_min: rule.range_min?.toNumber() ?? null,
    range_max: rule.range_max?.toNumber() ?? null,
    valid_from: day(rule.valid_from),
    valid_to: day(rule.valid_to),
    basis: rule.basis,
    price_list_id: rule.price_list_id,
    markup_percent: rule.markup_percent.toNumber(),
    discount_percent: rule.discount_percent.toNumber(),
  };
}

function toGroupResponse(group: StoredGroup): PriceGroupResponseDto {
  const rules = group.rules.map(toRuleDto);
  return {
    id: group.id,
    code: group.code,
    name: group.name,
    is_active: group.is_active,
    is_default: group.is_default,
    customer_count: group._count.customers,
    rules,
    overlaps: findOverlaps(rules),
  };
}

const dateValue = (value: string | null | undefined) =>
  value ? new Date(`${value.slice(0, 10)}T00:00:00.000Z`) : null;

/** Which parts the rule is for; an empty condition is stored as null. */
function ruleConditions(rule: PriceRuleDto) {
  return {
    brand_id: rule.brand_id ?? null,
    parts_group_id: rule.parts_group_id ?? null,
    revenue_group_id: rule.revenue_group_id ?? null,
    range_basis: rule.range_basis ?? null,
    range_min: rule.range_min ?? null,
    range_max: rule.range_max ?? null,
    valid_from: dateValue(rule.valid_from),
    valid_to: dateValue(rule.valid_to),
  };
}

function ruleData(rule: PriceRuleDto) {
  return {
    ...ruleConditions(rule),
    sequence: rule.sequence,
    name: rule.name,
    basis: rule.basis,
    price_list_id: rule.price_list_id ?? null,
    markup_percent: rule.markup_percent ?? 0,
    discount_percent: rule.discount_percent ?? 0,
    is_active: true,
  };
}

function codeTaken(error: unknown): never {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  ) {
    throw new ConflictException({
      code: 'PARTS_PRICING_CODE_TAKEN',
      message: 'This code is already in use.',
    });
  }
  throw error;
}

function unknownReference(): BadRequestException {
  return new BadRequestException({
    code: 'PARTS_PRICING_REFERENCE_UNKNOWN',
    message: 'A rule refers to a record that was not found.',
  });
}

const present = <T>(values: (T | null | undefined)[]): T[] => [
  ...new Set(values.filter((value): value is T => value != null)),
];

@Injectable()
export class PartsPricingService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
  ) {}

  async resolve(
    dto: ResolvePartsPricesDto,
  ): Promise<ResolvePartsPricesResponseDto> {
    const prices = await priceParts(
      this.prisma,
      await this.tenantContext.getTenantId(),
      {
        customerId: orderPayerOf({
          customer_id: dto.customer_id ?? null,
          bill_to_customer_id: dto.bill_to_customer_id,
        }).customerId,
        siteId: await this.siteContext.getSiteId(),
        costBearer: dto.cost_bearer,
        vehicleId: dto.vehicle_id,
      },
      dto.part_ids,
    );
    return {
      items: [...prices].map(([id, price]) => toPriceResponse(id, price)),
    };
  }

  /** What a group gives for one part on a day, with the rules it had to skip. */
  async preview(
    dto: PreviewPartsPriceDto,
  ): Promise<PreviewPartsPriceResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const group = await loadPriceGroup(this.prisma, tenantId, dto.group_id);
    const part = await this.prisma.catalogItem.findFirst({
      where: {
        tenant_id: tenantId,
        sku: { equals: dto.sku.trim(), mode: 'insensitive' },
      },
      select: { id: true },
    });
    if (!group || !part) throw new NotFoundException('Group or part not found');
    const testDay =
      dto.day?.slice(0, 10) ??
      (await pricingDay(
        this.prisma,
        tenantId,
        await this.siteContext.getSiteId(),
      ));
    const parts = await loadParts(
      this.prisma,
      tenantId,
      [part.id],
      group,
      testDay,
    );
    const price = resolvePartsPrice({
      part: parts.get(part.id)!,
      group,
      day: testDay,
    });
    return {
      ...toPriceResponse(part.id, price),
      skipped: price.skipped.map((rule) => ({
        rule_name: rule.ruleName,
        reason: rule.reason,
      })),
    };
  }

  async listGroups(): Promise<PriceGroupResponseDto[]> {
    const groups = await this.prisma.partsPriceGroup.findMany({
      where: { tenant_id: await this.tenantContext.getTenantId() },
      include: GROUP_INCLUDE,
      orderBy: { code: 'asc' },
    });
    return groups.map(toGroupResponse);
  }

  async saveGroup(
    id: string | null,
    dto: CreatePriceGroupDto | UpdatePriceGroupDto,
  ): Promise<PriceGroupResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    if (dto.rules) {
      assertRulesValid(dto.rules);
      await this.assertReferences(tenantId, dto.rules);
    }
    const { rules, ...fields } = dto;
    const groupId = await this.prisma
      .$transaction(async (tx) => {
        if (fields.is_default) {
          await tx.partsPriceGroup.updateMany({
            where: { tenant_id: tenantId, is_default: true },
            data: { is_default: false },
          });
        }
        let target = id;
        if (target) {
          const updated = await tx.partsPriceGroup.updateMany({
            where: { id: target, tenant_id: tenantId },
            data: { ...fields, updatedAt: new Date() },
          });
          if (updated.count === 0) throw new NotFoundException('Not found');
        } else {
          const created = await tx.partsPriceGroup.create({
            data: {
              ...(fields as Omit<CreatePriceGroupDto, 'rules'>),
              tenant_id: tenantId,
            },
          });
          target = created.id;
        }
        if (rules) await this.replaceRules(tx, tenantId, target, rules);
        return target;
      })
      .catch(codeTaken);
    const group = await this.prisma.partsPriceGroup.findFirstOrThrow({
      where: { id: groupId, tenant_id: tenantId },
      include: GROUP_INCLUDE,
    });
    return toGroupResponse(group);
  }

  /** Keeps rule ids; a removed rule that a line used is deactivated, not deleted. */
  async replaceRules(
    tx: Prisma.TransactionClient,
    tenantId: string,
    groupId: string,
    rules: PriceRuleDto[],
  ): Promise<void> {
    const stored = await tx.partsPriceRule.findMany({
      where: { tenant_id: tenantId, group_id: groupId },
      select: { id: true, sequence: true },
    });
    const storedIds = new Set(stored.map((rule) => rule.id));
    if (rules.some((rule) => rule.id && !storedIds.has(rule.id))) {
      throw unknownReference();
    }
    // Negative sequences free the unique numbers; inactive rules keep theirs.
    let parked = Math.min(0, ...stored.map((rule) => rule.sequence));
    for (const rule of stored) {
      parked -= 1;
      await tx.partsPriceRule.updateMany({
        where: { id: rule.id, tenant_id: tenantId },
        data: { sequence: parked },
      });
    }
    for (const rule of rules) {
      if (rule.id) {
        await tx.partsPriceRule.updateMany({
          where: { id: rule.id, tenant_id: tenantId },
          data: ruleData(rule),
        });
      } else {
        await tx.partsPriceRule.create({
          data: { ...ruleData(rule), tenant_id: tenantId, group_id: groupId },
        });
      }
    }
    const kept = new Set(rules.map((rule) => rule.id));
    const removed = [...storedIds].filter((ruleId) => !kept.has(ruleId));
    if (removed.length === 0) return;
    const where = { tenant_id: tenantId, price_rule_id: { in: removed } };
    const used = await Promise.all(
      [tx.salesOrderItem, tx.workshopTaskLineItem, tx.invoiceItem].map(
        (model) =>
          (model as typeof tx.salesOrderItem).findMany({
            where,
            select: { price_rule_id: true },
            distinct: ['price_rule_id'],
          }),
      ),
    );
    const usedIds = present(used.flat().map((line) => line.price_rule_id));
    await tx.partsPriceRule.updateMany({
      where: { tenant_id: tenantId, id: { in: usedIds } },
      data: { is_active: false },
    });
    await tx.partsPriceRule.deleteMany({
      where: {
        tenant_id: tenantId,
        id: { in: removed.filter((ruleId) => !usedIds.includes(ruleId)) },
      },
    });
  }

  private async assertReferences(
    tenantId: string,
    rules: PriceRuleDto[],
  ): Promise<void> {
    const where = <T>(ids: T[]) => ({
      where: { tenant_id: tenantId, id: { in: ids } },
    });
    const brands = present(rules.map((r) => r.brand_id));
    const partGroups = present(rules.map((r) => r.parts_group_id));
    const revenueGroups = present(rules.map((r) => r.revenue_group_id));
    const priceLists = present(rules.map((r) => r.price_list_id));
    const counts = await Promise.all([
      this.prisma.brand.count(where(brands)),
      this.prisma.partsGroup.count(where(partGroups)),
      this.prisma.revenueGroup.count(where(revenueGroups)),
      this.prisma.partsPriceList.count(where(priceLists)),
    ]);
    const expected = [brands, partGroups, revenueGroups, priceLists];
    if (counts.some((count, i) => count !== expected[i].length)) {
      throw unknownReference();
    }
  }

  async listPartGroups(): Promise<NamedCodeResponseDto[]> {
    return this.prisma.partsGroup.findMany({
      where: { tenant_id: await this.tenantContext.getTenantId() },
      orderBy: { code: 'asc' },
      select: { id: true, code: true, name: true, is_active: true },
    });
  }

  async savePartGroup(
    id: string | null,
    dto: CreateNamedCodeDto | UpdateNamedCodeDto,
  ): Promise<NamedCodeResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const select = { id: true, code: true, name: true, is_active: true };
    if (!id) {
      return this.prisma.partsGroup
        .create({
          data: { ...(dto as CreateNamedCodeDto), tenant_id: tenantId },
          select,
        })
        .catch(codeTaken);
    }
    const updated = await this.prisma.partsGroup
      .updateMany({ where: { id, tenant_id: tenantId }, data: dto })
      .catch(codeTaken);
    if (updated.count === 0) throw new NotFoundException('Not found');
    return this.prisma.partsGroup.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
      select,
    });
  }

  async listPriceLists(): Promise<PriceListResponseDto[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const [lists, stats] = await Promise.all([
      this.prisma.partsPriceList.findMany({
        where: { tenant_id: tenantId },
        orderBy: { code: 'asc' },
      }),
      this.prisma.partsPriceListItem.groupBy({
        by: ['price_list_id'],
        where: { tenant_id: tenantId },
        _max: { valid_from: true },
        _count: { _all: true },
      }),
    ]);
    return lists.map((list) => {
      const stat = stats.find((row) => row.price_list_id === list.id);
      return {
        id: list.id,
        code: list.code,
        name: list.name,
        is_active: list.is_active,
        newest_price_date: day(stat?._max.valid_from ?? null),
        price_count: stat?._count._all ?? 0,
      };
    });
  }

  async savePriceList(
    id: string | null,
    dto: CreateNamedCodeDto | UpdateNamedCodeDto,
  ): Promise<PriceListResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    let target = id;
    if (!target) {
      const created = await this.prisma.partsPriceList
        .create({
          data: { ...(dto as CreateNamedCodeDto), tenant_id: tenantId },
        })
        .catch(codeTaken);
      target = created.id;
    } else {
      const updated = await this.prisma.partsPriceList
        .updateMany({ where: { id: target, tenant_id: tenantId }, data: dto })
        .catch(codeTaken);
      if (updated.count === 0) throw new NotFoundException('Not found');
    }
    const lists = await this.listPriceLists();
    return lists.find((list) => list.id === target)!;
  }
}
