import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreateLaborPriceGroupDto,
  UpdateLaborPriceGroupDto,
} from './dto/labor-price-group.dto.js';
import {
  pickRateAt,
  toIsoDate,
  type PriceGroupRateRow,
} from './labor-price-group-rate.helpers.js';
import { withConflictHandling } from './labor-shared.helpers.js';

type PriceGroupRow = {
  id: string;
  code: string;
  name: string;
  hourly_rate: Prisma.Decimal;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
  rates?: PriceGroupRateRow[];
};

const ratesNewestFirst = { orderBy: { valid_from: 'desc' as const } };

function mapPriceGroup(row: PriceGroupRow) {
  const rates = row.rates ?? [];
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    hourly_rate: Number(
      pickRateAt(row.hourly_rate, rates, toIsoDate(new Date())),
    ),
    rates: rates.map((rate) => ({
      id: rate.id,
      hourly_rate: Number(rate.hourly_rate),
      valid_from: toIsoDate(rate.valid_from),
    })),
    is_active: row.is_active,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function codeTakenMessage(code: string | undefined): string {
  return `Labor price group with code "${code ?? ''}" already exists`;
}

/** Labor price groups (hourly rate per customer group). Never hard-deleted: deactivate instead. */
@Injectable()
export class LaborPriceGroupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async findAll() {
    const tenantId = await this.tenantContext.getTenantId();
    const rows = await this.prisma.laborPriceGroup.findMany({
      where: { tenant_id: tenantId },
      orderBy: [{ code: 'asc' }],
      include: { rates: ratesNewestFirst },
    });
    return { data: rows.map(mapPriceGroup) };
  }

  /** Writes are limited to OWNER and ADMIN; the controller has no role guard of its own. */
  private assertCanManage() {
    const role = this.tenantContext.getAuthenticatedUser()?.role;
    if (role !== 'OWNER' && role !== 'ADMIN') {
      throw new ForbiddenException(
        'Only OWNER or ADMIN can manage labor price groups.',
      );
    }
  }

  async create(dto: CreateLaborPriceGroupDto) {
    this.assertCanManage();
    const tenantId = await this.tenantContext.getTenantId();
    return withConflictHandling(async () => {
      const created = await this.prisma.laborPriceGroup.create({
        data: {
          tenant_id: tenantId,
          code: dto.code,
          name: dto.name,
          hourly_rate: new Prisma.Decimal(dto.hourly_rate),
          is_active: dto.is_active ?? true,
        },
      });
      return mapPriceGroup(created);
    }, codeTakenMessage(dto.code));
  }

  async update(id: string, dto: UpdateLaborPriceGroupDto) {
    this.assertCanManage();
    const tenantId = await this.tenantContext.getTenantId();
    if (dto.valid_from !== undefined && dto.hourly_rate === undefined) {
      throw new BadRequestException('valid_from needs an hourly_rate');
    }
    const today = toIsoDate(new Date());
    const validFrom = dto.valid_from ?? today;
    if (validFrom < today) {
      throw new BadRequestException('valid_from must not be in the past');
    }
    return withConflictHandling(async () => {
      const existing = await this.prisma.laborPriceGroup.findFirst({
        where: { id, tenant_id: tenantId },
        include: { rates: ratesNewestFirst },
      });
      if (!existing) {
        throw new NotFoundException(
          `Labor price group with ID "${id}" not found`,
        );
      }
      const rateChange = dto.hourly_rate;
      const startsNow = validFrom <= today;
      const updated = await this.prisma.$transaction(async (tx) => {
        if (rateChange !== undefined) {
          const rate = new Prisma.Decimal(rateChange);
          const baselineDate = toIsoDate(existing.created_at);
          if (existing.rates.length === 0 && baselineDate < validFrom) {
            await tx.laborPriceGroupRate.create({
              data: {
                tenant_id: tenantId,
                labor_price_group_id: id,
                hourly_rate: existing.hourly_rate,
                valid_from: new Date(`${baselineDate}T00:00:00.000Z`),
              },
            });
          }
          const validFromDate = new Date(`${validFrom}T00:00:00.000Z`);
          await tx.laborPriceGroupRate.upsert({
            where: {
              tenant_id_labor_price_group_id_valid_from: {
                tenant_id: tenantId,
                labor_price_group_id: id,
                valid_from: validFromDate,
              },
            },
            create: {
              tenant_id: tenantId,
              labor_price_group_id: id,
              hourly_rate: rate,
              valid_from: validFromDate,
            },
            update: { hourly_rate: rate },
          });
        }
        return tx.laborPriceGroup.update({
          where: { tenant_id_id: { tenant_id: tenantId, id } },
          data: {
            ...(dto.code !== undefined ? { code: dto.code } : {}),
            ...(dto.name !== undefined ? { name: dto.name } : {}),
            ...(rateChange !== undefined && startsNow
              ? { hourly_rate: new Prisma.Decimal(rateChange) }
              : {}),
            ...(dto.is_active !== undefined
              ? { is_active: dto.is_active }
              : {}),
          },
          include: { rates: ratesNewestFirst },
        });
      });
      return mapPriceGroup(updated);
    }, codeTakenMessage(dto.code));
  }

  /**
   * Open labor lines of this group's customers whose stored hourly rate differs
   * from the planned rate: lines of tasks that are not done, on orders that are
   * not closed, scheduled on or after the change date (or not scheduled yet).
   */
  async rateImpact(id: string, hourlyRate: number, validFrom: string) {
    this.assertCanManage();
    const tenantId = await this.tenantContext.getTenantId();
    const group = await this.prisma.laborPriceGroup.findFirst({
      where: { id, tenant_id: tenantId },
      select: { id: true },
    });
    if (!group) {
      throw new NotFoundException(
        `Labor price group with ID "${id}" not found`,
      );
    }
    const open_positions = await this.prisma.workshopTaskLineItem.count({
      where: {
        tenant_id: tenantId,
        type: 'LABOR',
        hourly_rate_snapshot: { not: new Prisma.Decimal(hourlyRate) },
        workshop_task: {
          status: { not: 'DONE' },
          OR: [
            { scheduled_date: null },
            { scheduled_date: { gte: new Date(`${validFrom}T00:00:00.000Z`) } },
          ],
          workshop_order: {
            status: { in: ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'] },
            customer: { labor_price_group_id: id },
          },
        },
      },
    });
    return { open_positions };
  }
}
