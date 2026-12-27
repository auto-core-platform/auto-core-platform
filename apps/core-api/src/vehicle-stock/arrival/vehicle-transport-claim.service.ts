import { findCarrier } from './find-carrier.js';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  VehicleCostCategory,
  VehicleLedgerEntryType,
  VehicleTransportClaimStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { VehicleCostVisibility } from '../vehicle-cost-visibility.js';
import { VehicleLedgerService } from '../vehicle-ledger.service.js';
import { isDealerStock } from '../vehicle-in-stock.js';
import { lockVehicleForPartyWrite } from '../../vehicle/vehicle-party.writer.js';
import type {
  RecordClaimRefundDto,
  UpdateTransportClaimDto,
} from './dto/vehicle-arrival.dto.js';
import { dayToDate, followUpDate } from './arrival.rules.js';

const PAGE_SIZE = 20;

const CLAIM_INCLUDE = {
  vendor: { select: { id: true, name: true, claim_follow_up_days: true } },
  check: {
    select: {
      id: true,
      cleared_at: true,
      has_findings: true,
      missing_items: true,
      repair_workshop_order_id: true,
      damages: {
        orderBy: { createdAt: 'asc' },
        select: { id: true, place: true },
      },
      vehicle: {
        select: {
          id: true,
          vin: true,
          make: true,
          model: true,
          plate: true,
          mileage: true,
          stock_status: true,
        },
      },
    },
  },
} satisfies Prisma.VehicleTransportClaimInclude;

type ClaimRow = Prisma.VehicleTransportClaimGetPayload<{
  include: typeof CLAIM_INCLUDE;
}>;

/** Claims against carrier or manufacturer (AUT-4603). */
@Injectable()
export class VehicleTransportClaimService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly ledger: VehicleLedgerService,
    private readonly costVisibility: VehicleCostVisibility,
  ) {}

  async list(status: VehicleTransportClaimStatus = 'OPEN', page = 1) {
    const scope = await this.scope();
    const where = { ...scope, status };
    const [claims, total] = await Promise.all([
      this.prisma.vehicleTransportClaim.findMany({
        where,
        orderBy: [
          { follow_up_on: { sort: 'asc', nulls: 'last' } },
          { createdAt: 'asc' },
          { id: 'asc' },
        ],
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        include: CLAIM_INCLUDE,
      }),
      this.prisma.vehicleTransportClaim.count({ where }),
    ]);
    return {
      data: await this.present(scope.tenant_id, claims),
      meta: {
        total,
        page,
        limit: PAGE_SIZE,
        pageCount: Math.ceil(total / PAGE_SIZE),
      },
    };
  }

  /** One damage photo, loaded when the user asks for it. */
  async photo(damageId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const damage = await this.prisma.vehicleArrivalDamage.findFirst({
      where: {
        id: damageId,
        tenant_id: tenantId,
        photo_data_url: { not: null },
        check: {
          OR: [
            { site_id: siteId },
            { vehicle: { location: { site_id: siteId } } },
          ],
        },
      },
      select: { photo_data_url: true },
    });
    if (!damage) {
      throw new NotFoundException({
        code: 'VEHICLE_ARRIVAL_CHECK_NOT_FOUND',
        message: 'Arrival check not found',
      });
    }
    return { photo_data_url: damage.photo_data_url };
  }

  async update(claimId: string, dto: UpdateTransportClaimDto) {
    const claim = await this.find(claimId);
    const vendorId =
      dto.vendor_id === undefined ? claim.vendor_id : dto.vendor_id;
    const vendor = await findCarrier(
      this.prisma,
      claim.tenant_id,
      dto.vendor_id,
    );
    const changed =
      dto.vendor_id !== undefined && dto.vendor_id !== claim.vendor_id;
    const carrierDays = changed ? vendor?.claim_follow_up_days : null;
    const days = dto.carrier_follow_up_days;
    if (days !== undefined && vendorId) {
      await this.prisma.vendor.updateMany({
        where: { id: vendorId, tenant_id: claim.tenant_id },
        data: { claim_follow_up_days: days },
      });
    }
    await this.prisma.vehicleTransportClaim.updateMany({
      where: { id: claim.id, tenant_id: claim.tenant_id },
      data: {
        vendor_id: dto.vendor_id,
        reported_on: optionalDay(dto.reported_on),
        claim_number:
          dto.claim_number === undefined ? undefined : dto.claim_number || null,
        expected_amount: dto.expected_amount,
        follow_up_on: nextFollowUp(dto, claim.reported_on, carrierDays),
        status: dto.status,
      },
    });
    return this.one(claimId);
  }

  /**
   * A refund that arrives while the car is not sold lowers its cost; after the sale it stays on the claim and is shown
   * separately, because the margin is already invoiced.
   */
  async recordRefund(claimId: string, dto: RecordClaimRefundDto) {
    const claim = await this.find(claimId);
    const { vehicle } = claim.check;
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.vehicleTransportClaim.updateMany({
        where: {
          id: claim.id,
          tenant_id: claim.tenant_id,
          refund_amount: null,
        },
        data: {
          refund_amount: dto.amount,
          refund_received_on: dayToDate(dto.received_on),
        },
      });
      if (claimed.count === 0) {
        throw new ConflictException({
          code: 'VEHICLE_TRANSPORT_CLAIM_REFUND_EXISTS',
          message: 'The refund of this claim is already recorded',
        });
      }
      // The row lock makes a sale invoice of the same car wait, or be seen here.
      await lockVehicleForPartyWrite(tx, claim.tenant_id, vehicle.id);
      const current = await tx.vehicle.findFirst({
        where: { id: vehicle.id, tenant_id: claim.tenant_id },
        select: { inventory_role: true, stock_status: true },
      });
      if (!isDealerStock(current)) return;
      const entry = await this.ledger.append(
        {
          vehicleId: vehicle.id,
          entryType: VehicleLedgerEntryType.ADJUSTMENT,
          amount: new Prisma.Decimal(dto.amount).neg(),
          costCategory: VehicleCostCategory.REPAIR,
          documentReference: claim.claim_number ?? undefined,
          notes: claim.vendor?.name,
        },
        tx,
      );
      await tx.vehicleTransportClaim.updateMany({
        where: { id: claim.id, tenant_id: claim.tenant_id },
        data: { refund_ledger_entry_id: entry.id },
      });
    });
    return this.one(claimId);
  }

  private async scope() {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    return { tenant_id: tenantId, check: { site_id: siteId } };
  }

  private async find(claimId: string): Promise<ClaimRow> {
    const scope = await this.scope();
    const claim = await this.prisma.vehicleTransportClaim.findFirst({
      where: { ...scope, id: claimId },
      include: CLAIM_INCLUDE,
    });
    if (!claim) {
      throw new NotFoundException({
        code: 'VEHICLE_TRANSPORT_CLAIM_NOT_FOUND',
        message: 'Claim not found',
      });
    }
    return claim;
  }

  private async one(claimId: string) {
    const claim = await this.find(claimId);
    return (await this.present(claim.tenant_id, [claim]))[0];
  }

  /** The claim as the page reads it: cost, and which damages have a photo, without the photos. */
  private async present(tenantId: string, claims: ClaimRow[]) {
    const damageIds = claims.flatMap((claim) =>
      claim.check.damages.map((damage) => damage.id),
    );
    const photos = damageIds.length
      ? await this.prisma.vehicleArrivalDamage.findMany({
          where: {
            tenant_id: tenantId,
            id: { in: damageIds },
            photo_data_url: { not: null },
          },
          select: { id: true },
        })
      : [];
    const withPhoto = new Set(photos.map((row) => row.id));
    const priced = await this.withCost(tenantId, claims);
    return priced.map((claim) => ({
      ...claim,
      check: {
        ...claim.check,
        damages: claim.check.damages.map((damage) => ({
          ...damage,
          has_photo: withPhoto.has(damage.id),
        })),
      },
    }));
  }

  /** Adds the booked repair cost and what stays on the car; both are cost, so only with the cost right. */
  private async withCost(tenantId: string, claims: ClaimRow[]) {
    const costs = (await this.costVisibility.canRead())
      ? await this.repairCosts(tenantId, claims)
      : new Map<string, Prisma.Decimal>();
    return claims.map((claim) => {
      const orderId = claim.check.repair_workshop_order_id;
      const repair = orderId ? costs.get(orderId) : undefined;
      return {
        ...claim,
        repair_cost: repair?.toFixed(2) ?? null,
        difference:
          repair && claim.refund_amount
            ? repair.minus(claim.refund_amount).toFixed(2)
            : null,
      };
    });
  }

  private async repairCosts(tenantId: string, claims: ClaimRow[]) {
    const orderIds = claims.flatMap(
      (claim) => claim.check.repair_workshop_order_id ?? [],
    );
    if (orderIds.length === 0) return new Map<string, Prisma.Decimal>();
    const rows = await this.prisma.vehicleLedgerEntry.groupBy({
      by: ['workshop_order_id'],
      where: {
        tenant_id: tenantId,
        workshop_order_id: { in: orderIds },
        // Fee lines of the repair order are booked as external cost (AUT-4682).
        entry_type: {
          in: [
            VehicleLedgerEntryType.WORKSHOP_COST,
            VehicleLedgerEntryType.ADJUSTMENT,
          ],
        },
      },
      _sum: { amount: true },
    });
    return new Map(
      rows.flatMap((row) =>
        row.workshop_order_id && row._sum.amount
          ? [[row.workshop_order_id, row._sum.amount] as const]
          : [],
      ),
    );
  }
}

function optionalDay(day: string | null | undefined) {
  if (day === undefined) return undefined;
  return day ? dayToDate(day) : null;
}

/** An entered date wins; new carrier days, or another carrier's days, move the date from the reported day. */
function nextFollowUp(
  dto: UpdateTransportClaimDto,
  reportedOn: Date | null,
  newCarrierDays: number | null | undefined,
): Date | null | undefined {
  if (dto.follow_up_on !== undefined) return optionalDay(dto.follow_up_on);
  const days = dto.carrier_follow_up_days ?? newCarrierDays;
  if (days === null || days === undefined) return undefined;
  const base = dto.reported_on ? dayToDate(dto.reported_on) : reportedOn;
  return base ? followUpDate(base, days) : undefined;
}
