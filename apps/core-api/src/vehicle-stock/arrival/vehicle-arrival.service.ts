import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  Prisma,
  VehicleArrivalOrigin,
  VehicleStockStatus,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { PushNotifierService } from '../../push/push-notifier.service.js';
import { viennaIsoDay } from '../gewaehrleistung/gewaehrleistung-status.js';
import { DEALER_INVENTORY_ROLES } from '../vehicle-stock-query.service.js';
import type { CreateArrivalCheckDto } from './dto/vehicle-arrival.dto.js';
import {
  claimPartiesFor,
  dayToDate,
  followUpDate,
  hasArrivalFindings,
} from './arrival.rules.js';
import {
  arrivalFindingPush,
  findSalespersonUserId,
} from './vehicle-arrival.notification.js';

const ARRIVED_STATUSES: VehicleStockStatus[] = [
  VehicleStockStatus.IN_STOCK,
  VehicleStockStatus.RESERVED,
  VehicleStockStatus.IN_PREP,
];

const CANDIDATE_LIMIT = 20;

// Photos and the signature are large; no answer carries them. A photo is loaded on its own.
const CHECK_OMIT = { signature_data_url: true } as const;
const CHECK_INCLUDE = {
  damages: { orderBy: { createdAt: 'asc' }, omit: { photo_data_url: true } },
  claims: { orderBy: { createdAt: 'asc' } },
  carrier: { select: { id: true, name: true } },
} satisfies Prisma.VehicleArrivalCheckInclude;

@Injectable()
export class VehicleArrivalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly push: PushNotifierService,
  ) {}

  /** Cars at the site to choose from: without a search only those not checked yet. */
  async candidates(search?: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const term = search?.trim();
    const vehicles = await this.prisma.vehicle.findMany({
      where: {
        ...this.arrivedWhere(tenantId, siteId),
        ...(term
          ? {
              OR: [
                { vin: { contains: term, mode: 'insensitive' } },
                { plate: { contains: term, mode: 'insensitive' } },
              ],
            }
          : { arrivalChecks: { none: {} } }),
      },
      orderBy: { stock_received_at: 'desc' },
      take: CANDIDATE_LIMIT,
      select: {
        id: true,
        vin: true,
        make: true,
        model: true,
        plate: true,
        mileage: true,
        purchases: {
          where: { status: 'RECEIVED' },
          orderBy: { received_at: 'desc' },
          take: 1,
          select: {
            acquisition_kind: true,
            equipmentSelections: {
              where: { assertion: 'PRESENT' },
              select: {
                option: { select: { label_de: true, label_en: true } },
              },
            },
            equipmentFreeTextItems: {
              orderBy: { sort_order: 'asc' },
              select: { text: true },
            },
          },
        },
      },
    });
    return vehicles.map(({ purchases, ...vehicle }) => ({
      ...vehicle,
      trade_in: purchases[0]?.acquisition_kind === 'TRADE_IN',
      ordered_options: [
        ...(purchases[0]?.equipmentSelections ?? []).map((row) => row.option),
        ...(purchases[0]?.equipmentFreeTextItems ?? []).map((row) => ({
          label_de: row.text,
          label_en: row.text,
        })),
      ],
    }));
  }

  /** Every check of one car and whether it may be delivered. A moved car takes its checks with it. */
  async forVehicle(vehicleId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const checks = await this.prisma.vehicleArrivalCheck.findMany({
      where: {
        ...atCurrentSite(siteId),
        tenant_id: tenantId,
        vehicle_id: vehicleId,
      },
      orderBy: { createdAt: 'desc' },
      include: CHECK_INCLUDE,
      omit: CHECK_OMIT,
    });
    return {
      delivery_blocked: checks.some(
        (check) => check.has_findings && !check.cleared_at,
      ),
      checks,
    };
  }

  async create(dto: CreateArrivalCheckDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const userId = this.tenantContext.getAuthenticatedUser()?.userId;
    const sent = await this.findByRequestId(tenantId, dto.client_request_id);
    if (sent) return sent;

    const vehicle = await this.prisma.vehicle.findFirst({
      where: { ...this.arrivedWhere(tenantId, siteId), id: dto.vehicle_id },
      select: {
        vin: true,
        purchases: {
          where: { status: 'RECEIVED' },
          orderBy: { received_at: 'desc' },
          take: 1,
          select: { acquisition_kind: true },
        },
      },
    });
    if (!vehicle) {
      throw new NotFoundException({
        code: 'VEHICLE_ARRIVAL_VEHICLE_NOT_FOUND',
        message: 'This car is not in stock at this site',
      });
    }
    const origin = originOf(vehicle.purchases[0]?.acquisition_kind, dto.origin);
    const carrier = await this.findCarrier(
      tenantId,
      origin === VehicleArrivalOrigin.DELIVERY
        ? dto.carrier_vendor_id
        : undefined,
    );
    const hasFindings = hasArrivalFindings(dto);
    const today = dayToDate(viennaIsoDay(new Date()));

    const { check, pushIds } = await this.prisma.$transaction(async (tx) => {
      const created = await tx.vehicleArrivalCheck.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          vehicle_id: dto.vehicle_id,
          client_request_id: dto.client_request_id,
          origin,
          carrier_vendor_id: carrier?.id,
          vin: vehicle.vin,
          mileage: dto.mileage,
          key_count: dto.key_count,
          papers_present: dto.papers_present,
          missing_items: dto.missing_items ?? [],
          has_findings: hasFindings,
          driver_name: dto.driver_name || null,
          signature_data_url: dto.signature_data_url,
          checked_by_user_id: userId,
        },
      });
      for (const damage of dto.damages ?? []) {
        await tx.vehicleArrivalDamage.create({
          data: {
            tenant_id: tenantId,
            check_id: created.id,
            place: damage.place,
            note: damage.note || null,
            photo_data_url: damage.photo_data_url,
          },
        });
      }
      if (origin === VehicleArrivalOrigin.DELIVERY) {
        await this.openClaims(tx, tenantId, created.id, dto, carrier, today);
      }
      const salesperson = hasFindings
        ? await findSalespersonUserId(tx, tenantId, siteId, dto.vehicle_id)
        : null;
      const written = salesperson
        ? await this.push.enqueueUserInTx(
            tx,
            arrivalFindingPush({
              tenantId,
              checkId: created.id,
              userId: salesperson,
            }),
          )
        : [];
      return {
        check: await tx.vehicleArrivalCheck.findFirstOrThrow({
          where: { id: created.id, tenant_id: tenantId },
          include: CHECK_INCLUDE,
          omit: CHECK_OMIT,
        }),
        pushIds: written,
      };
    });
    await this.push.wakeUp(tenantId, pushIds);
    return check;
  }

  /** The findings are dealt with: the car may be delivered again. */
  async clear(checkId: string) {
    const check = await this.findCheck(checkId);
    await this.prisma.vehicleArrivalCheck.updateMany({
      where: { id: check.id, tenant_id: check.tenant_id, cleared_at: null },
      data: { cleared_at: new Date() },
    });
    return this.findCheck(checkId);
  }

  /** Links the preparation order that repairs the damage; its cost counts towards the claim. */
  async linkRepairOrder(checkId: string, workshopOrderId: string) {
    const check = await this.findCheck(checkId);
    const order = await this.prisma.workshopOrder.findFirst({
      where: {
        id: workshopOrderId,
        tenant_id: check.tenant_id,
        site_id: await this.siteContext.getSiteId(),
        vehicle_id: check.vehicle_id,
        purpose: WorkshopOrderPurpose.STOCK_PREP,
        status: { not: WorkshopOrderStatus.CANCELLED },
      },
      select: { id: true },
    });
    if (!order) {
      throw new UnprocessableEntityException({
        code: 'VEHICLE_ARRIVAL_REPAIR_ORDER_INVALID',
        message: 'This is not a preparation order of this car',
      });
    }
    await this.prisma.vehicleArrivalCheck.updateMany({
      where: { id: check.id, tenant_id: check.tenant_id },
      data: { repair_workshop_order_id: order.id },
    });
    return this.findCheck(checkId);
  }

  private arrivedWhere(tenantId: string, siteId: string) {
    return {
      tenant_id: tenantId,
      location: { site_id: siteId },
      inventory_role: { in: [...DEALER_INVENTORY_ROLES] },
      stock_status: { in: ARRIVED_STATUSES },
    } satisfies Prisma.VehicleWhereInput;
  }

  private async findCheck(checkId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const check = await this.prisma.vehicleArrivalCheck.findFirst({
      where: { ...atCurrentSite(siteId), id: checkId, tenant_id: tenantId },
      include: CHECK_INCLUDE,
      omit: CHECK_OMIT,
    });
    if (!check) {
      throw new NotFoundException({
        code: 'VEHICLE_ARRIVAL_CHECK_NOT_FOUND',
        message: 'Arrival check not found',
      });
    }
    return check;
  }

  private findByRequestId(tenantId: string, requestId: string) {
    return this.prisma.vehicleArrivalCheck.findFirst({
      where: { tenant_id: tenantId, client_request_id: requestId },
      include: CHECK_INCLUDE,
      omit: CHECK_OMIT,
    });
  }

  private async findCarrier(tenantId: string, vendorId: string | undefined) {
    if (!vendorId) return null;
    const vendor = await this.prisma.vendor.findFirst({
      where: { id: vendorId, tenant_id: tenantId },
      select: { id: true, claim_follow_up_days: true },
    });
    if (!vendor) {
      throw new UnprocessableEntityException({
        code: 'VEHICLE_ARRIVAL_CARRIER_NOT_FOUND',
        message: 'Carrier not found',
      });
    }
    return vendor;
  }

  private async openClaims(
    tx: Prisma.TransactionClient,
    tenantId: string,
    checkId: string,
    dto: CreateArrivalCheckDto,
    carrier: { id: string; claim_follow_up_days: number | null } | null,
    today: Date,
  ) {
    for (const against of claimPartiesFor(dto)) {
      const isCarrier = against === 'CARRIER';
      await tx.vehicleTransportClaim.create({
        data: {
          tenant_id: tenantId,
          check_id: checkId,
          against,
          vendor_id: isCarrier ? carrier?.id : null,
          reported_on: today,
          follow_up_on: isCarrier
            ? followUpDate(today, carrier?.claim_follow_up_days)
            : null,
        },
      });
    }
  }
}

/** The car's site decides who may read and close its checks; a car without a lot stays with the check's site. */
function atCurrentSite(siteId: string): Prisma.VehicleArrivalCheckWhereInput {
  return {
    OR: [
      { vehicle: { location: { site_id: siteId } } },
      { site_id: siteId, vehicle: { location_id: null } },
    ],
  };
}

/** A trade-in is one whatever the client says; a car moved from another site is told by the user. */
function originOf(
  acquisitionKind: string | undefined,
  requested: VehicleArrivalOrigin | undefined,
): VehicleArrivalOrigin {
  if (requested === VehicleArrivalOrigin.TRANSFER) return requested;
  if (acquisitionKind === 'TRADE_IN') return VehicleArrivalOrigin.TRADE_IN;
  return VehicleArrivalOrigin.DELIVERY;
}
