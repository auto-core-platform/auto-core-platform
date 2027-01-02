import { Injectable } from '@nestjs/common';
import {
  AuditLogAction,
  VehicleNoticeStatus,
  VehicleNoticeType,
  VehicleRecordSource,
  type Prisma,
} from '@prisma/client';
import {
  loadHuAuEligibility,
  type HuAuEligibility,
} from '../common/country-pack/hu-au-eligibility.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { escapeLike } from '../common/utils/like-escape.util.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  HU_AU_CONVERSION_LIMIT,
  type ConvertHuAuServiceDatesResponseDto,
  type HuAuServiceDatesResponseDto,
} from './dto/vehicle-hu-au.dto.js';
import { writeNoticeAudit } from './vehicle-notice-audit.js';
import { dateToDay } from './vehicle-party-date.util.js';
import { VehiclePickerlQueryBuilder } from './vehicle-pickerl-query.builder.js';

/** Titles the imports give a service date; a hand-written title is kept. */
const IMPORTED_SERVICE_TITLE = 'Service';
const CONVERTED_TITLE = 'HU/AU';

/**
 * AUT-4309: dates imported as SERVICE before the HU/AU kind existed become HU/AU dates. Nothing
 * tells a HU/AU from a maintenance date, so the user picks them from a preview.
 */
@Injectable()
export class VehicleHuAuConversionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async preview(search?: string): Promise<HuAuServiceDatesResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const eligibility = await loadHuAuEligibility(this.prisma, tenantId);
    if (!eligibility.available) {
      return { data: [], total: 0 };
    }
    const ids = await convertibleIds(
      this.prisma,
      tenantId,
      convertibleWhere(tenantId, eligibility, search),
    );
    const notices = await this.prisma.vehicleNotice.findMany({
      where: {
        tenant_id: tenantId,
        id: { in: ids.slice(0, HU_AU_CONVERSION_LIMIT) },
      },
      orderBy: [{ due_date: 'asc' }, { id: 'asc' }],
      include: {
        vehicle: {
          select: {
            plate: true,
            make: true,
            model: true,
            customer: {
              select: {
                company_name: true,
                first_name: true,
                last_name: true,
              },
            },
          },
        },
      },
    });
    return {
      total: ids.length,
      data: notices.map((notice) => ({
        notice_id: notice.id,
        vehicle_id: notice.vehicle_id,
        plate: notice.vehicle.plate,
        vehicle: `${notice.vehicle.make} ${notice.vehicle.model}`,
        customer_name: customerName(notice.vehicle.customer),
        title: notice.title,
        due_date: dateToDay(notice.due_date) as string,
        due_mileage: notice.due_mileage,
        external_ref: notice.external_ref,
        note: notice.body,
      })),
    };
  }

  /** Converts the picked dates in one transaction, with one audit row per date. */
  async convert(
    noticeIds: string[],
  ): Promise<ConvertHuAuServiceDatesResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const converted = await this.prisma.$transaction(
      async (tx) => {
        const eligibility = await loadHuAuEligibility(tx, tenantId);
        if (!eligibility.available) {
          return 0;
        }
        const ids = await convertibleIds(tx, tenantId, {
          AND: [
            convertibleWhere(tenantId, eligibility),
            { id: { in: noticeIds } },
          ],
        });
        const notices = await tx.vehicleNotice.findMany({
          where: { tenant_id: tenantId, id: { in: ids } },
          orderBy: { id: 'asc' },
        });
        let count = 0;
        for (const before of notices) {
          const result = await tx.vehicleNotice.updateMany({
            where: {
              id: before.id,
              tenant_id: tenantId,
              type: VehicleNoticeType.SERVICE_DUE,
              status: VehicleNoticeStatus.OPEN,
            },
            data: {
              type: VehicleNoticeType.HU_AU_DUE,
              title:
                before.title === IMPORTED_SERVICE_TITLE
                  ? CONVERTED_TITLE
                  : before.title,
            },
          });
          if (result.count === 0) {
            continue;
          }
          const after = await tx.vehicleNotice.findFirstOrThrow({
            where: { id: before.id, tenant_id: tenantId },
          });
          await writeNoticeAudit(tx, {
            tenantId,
            noticeId: before.id,
            action: AuditLogAction.UPDATE,
            before,
            after,
          });
          count += 1;
        }
        return count;
      },
      { timeout: 60_000 },
    );
    return { converted, skipped: noticeIds.length - converted };
  }
}

/**
 * Ids of the matching dates, earliest first. A date whose reference already is a HU/AU date of the
 * same vehicle stays out: converting it would break the reference's uniqueness.
 */
async function convertibleIds(
  db: Prisma.TransactionClient | PrismaService,
  tenantId: string,
  where: Prisma.VehicleNoticeWhereInput,
): Promise<string[]> {
  const candidates = await db.vehicleNotice.findMany({
    where,
    orderBy: [{ due_date: 'asc' }, { id: 'asc' }],
    select: { id: true, vehicle_id: true, external_ref: true },
  });
  const refs = candidates.flatMap((row) => row.external_ref ?? []);
  if (refs.length === 0) {
    return candidates.map((row) => row.id);
  }
  const taken = await db.vehicleNotice.findMany({
    where: {
      tenant_id: tenantId,
      type: VehicleNoticeType.HU_AU_DUE,
      external_ref: { in: refs },
    },
    select: { vehicle_id: true, external_ref: true },
  });
  const keys = new Set(
    taken.map((row) => `${row.vehicle_id}|${row.external_ref}`),
  );
  return candidates
    .filter((row) => !keys.has(`${row.vehicle_id}|${row.external_ref}`))
    .map((row) => row.id);
}

/** Open imported SERVICE dates of vehicles that may carry a HU/AU date. */
function convertibleWhere(
  tenantId: string,
  eligibility: HuAuEligibility,
  search?: string,
): Prisma.VehicleNoticeWhereInput {
  return {
    AND: [
      {
        tenant_id: tenantId,
        type: VehicleNoticeType.SERVICE_DUE,
        status: VehicleNoticeStatus.OPEN,
        source: VehicleRecordSource.LEGACY_IMPORT,
        due_date: { not: null },
        vehicle: {
          decommissioned_at: null,
          OR: [
            siteless(eligibility),
            // `not: null` because an empty `notIn` also matches vehicles without a site.
            { site_id: { not: null, notIn: eligibility.blockedSiteIds } },
          ],
        },
      },
      ...searchWhere(search),
    ],
  };
}

/**
 * Vehicles without a site. In a tenant that also works in another country, one with a §57a record is
 * Austrian: converting its date would take the Pickerl away from it.
 */
function siteless(eligibility: HuAuEligibility): Prisma.VehicleWhereInput {
  if (!eligibility.mixed) {
    return { site_id: null };
  }
  return {
    site_id: null,
    inspection_records: { none: { inspection_type: 'PICKERL_57A' } },
  };
}

function searchWhere(
  search: string | undefined,
): Prisma.VehicleNoticeWhereInput[] {
  const vehicle = VehiclePickerlQueryBuilder.buildSearchWhere(search);
  if (!vehicle) {
    return [];
  }
  const text = {
    contains: escapeLike((search as string).trim()),
    mode: 'insensitive' as const,
  };
  return [
    {
      OR: [
        { vehicle },
        { external_ref: text },
        { body: text },
        { title: text },
      ],
    },
  ];
}

function customerName(
  customer: {
    company_name: string | null;
    first_name: string;
    last_name: string;
  } | null,
): string | null {
  if (!customer) {
    return null;
  }
  return (
    customer.company_name ||
    `${customer.first_name} ${customer.last_name}`.trim()
  );
}
