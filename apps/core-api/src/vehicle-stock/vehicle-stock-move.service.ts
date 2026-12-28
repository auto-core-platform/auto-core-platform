import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  LocationType,
  Prisma,
  VehicleInventoryRole,
  VehicleStockStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { lockSitesAndAssertActive } from '../site/document-retarget.helpers.js';
import type { MoveVehicleSiteDto } from './dto/move-vehicle-site.dto.js';
import type { VehicleMoveTargetsDto } from './dto/vehicle-move-targets.dto.js';
import {
  assertNoRunningPrep,
  moveDraftSales,
} from './vehicle-stock-move.helpers.js';

const DEALER_ROLES: readonly VehicleInventoryRole[] = [
  VehicleInventoryRole.USED,
  VehicleInventoryRole.NEW,
  VehicleInventoryRole.DEMO,
] as const;

const PARKED_STOCK_STATUSES: readonly VehicleStockStatus[] = [
  VehicleStockStatus.IN_STOCK,
  VehicleStockStatus.RESERVED,
  VehicleStockStatus.IN_PREP,
] as const;

type LockedVehicle = {
  id: string;
  location_id: string | null;
  site_id: string | null;
  inventory_role: VehicleInventoryRole;
  stock_status: VehicleStockStatus | null;
};

@Injectable()
export class VehicleStockMoveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async moveAcrossSites(vehicleId: string, dto: MoveVehicleSiteDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const sourceSiteId = await this.resolveVehicleSite(tenantId, vehicleId);
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();

    this.assertAuthorizedSite(authorizedSiteIds, sourceSiteId);
    this.assertAuthorizedSite(authorizedSiteIds, dto.toSiteId);
    if (sourceSiteId === dto.toSiteId) {
      throw new UnprocessableEntityException({
        code: 'VEHICLE_MOVE_SAME_SITE',
        message:
          'Use the same-site vehicle lot update for moves within one site',
      });
    }

    return this.prisma.$transaction(async (tx) => {
      await this.lockSitesAndValidateLegalEntity(
        tx,
        tenantId,
        sourceSiteId,
        dto.toSiteId,
      );

      const vehicle = await this.lockVehicle(tx, tenantId, vehicleId);
      this.assertMovableVehicle(vehicle, sourceSiteId, dto.expectedLocationId);
      await this.lockVehicleSales(tx, tenantId, vehicleId);
      await assertNoRunningPrep(
        tx,
        { tenantId, siteId: sourceSiteId, vehicleId },
        vehicle.stock_status,
      );

      const destination = await tx.storageLocation.findFirst({
        where: {
          id: dto.toLocationId,
          tenant_id: tenantId,
          site_id: dto.toSiteId,
          type: LocationType.vehicle_lot,
          is_system: false,
          deletedAt: null,
        },
        select: { id: true },
      });
      if (!destination) {
        throw new UnprocessableEntityException({
          code: 'VEHICLE_MOVE_LOT_INVALID',
          message:
            'Destination must be an active vehicle lot on the target site',
        });
      }

      const updated = await tx.vehicle.updateMany({
        where: {
          id: vehicleId,
          tenant_id: tenantId,
          location_id: dto.expectedLocationId,
          site_id: sourceSiteId,
          inventory_role: { in: [...DEALER_ROLES] },
          stock_status: { in: [...PARKED_STOCK_STATUSES] },
        },
        data: {
          site_id: dto.toSiteId,
          location_id: destination.id,
        },
      });
      if (updated.count === 0) {
        throw new ConflictException({
          code: 'VEHICLE_LOCATION_CHANGED',
          message:
            'Vehicle location or status changed concurrently. Please refresh.',
        });
      }

      await moveDraftSales(tx, {
        tenantId,
        vehicleId,
        toSiteId: dto.toSiteId,
        authorizedSiteIds,
        confirmed: dto.moveDraftSales === true,
      });

      return tx.vehicle.findFirst({
        where: { id: vehicleId, tenant_id: tenantId },
        include: { location: true },
      });
    });
  }

  /** Authorized sites of the same legal entity, with their vehicle lots. */
  async listMoveTargets(vehicleId: string): Promise<VehicleMoveTargetsDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const sourceSiteId = await this.resolveVehicleSite(tenantId, vehicleId);
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    this.assertAuthorizedSite(authorizedSiteIds, sourceSiteId);

    const source = await this.prisma.site.findFirst({
      where: { id: sourceSiteId, tenant_id: tenantId },
      select: { legal_entity_id: true },
    });
    if (!source) {
      throw new NotFoundException({
        code: 'VEHICLE_NOT_FOUND',
        message: `Vehicle ${vehicleId} not found`,
      });
    }
    const sites = await this.prisma.site.findMany({
      where: {
        tenant_id: tenantId,
        id: { in: authorizedSiteIds.filter((id) => id !== sourceSiteId) },
        legal_entity_id: source.legal_entity_id,
        is_active: true,
      },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    const lots = await this.prisma.storageLocation.findMany({
      where: {
        tenant_id: tenantId,
        site_id: { in: sites.map((site) => site.id) },
        type: LocationType.vehicle_lot,
        is_system: false,
        deletedAt: null,
      },
      select: { id: true, name: true, site_id: true },
      orderBy: { name: 'asc' },
    });
    return {
      sites: sites.map((site) => ({
        ...site,
        lots: lots
          .filter((lot) => lot.site_id === site.id)
          .map(({ id, name }) => ({ id, name })),
      })),
    };
  }

  private async resolveVehicleSite(
    tenantId: string,
    vehicleId: string,
  ): Promise<string> {
    const vehicle = await this.prisma.vehicle.findFirst({
      where: { id: vehicleId, tenant_id: tenantId },
      include: { location: true },
    });
    if (!vehicle) {
      throw new NotFoundException({
        code: 'VEHICLE_NOT_FOUND',
        message: `Vehicle ${vehicleId} not found`,
      });
    }
    if (!vehicle.location || !vehicle.site_id) {
      throw new UnprocessableEntityException({
        code: 'VEHICLE_PARKING_LOT_MISSING',
        message: 'Parked dealer vehicle must have a site-owned vehicle lot',
      });
    }
    return vehicle.location.site_id;
  }

  private assertAuthorizedSite(authorizedSiteIds: string[], siteId: string) {
    if (!authorizedSiteIds.includes(siteId)) {
      throw new UnprocessableEntityException({
        code: 'VEHICLE_MOVE_MEMBERSHIP_REQUIRED',
        message:
          'Active site membership is required on both vehicle move sites',
      });
    }
  }

  private async lockSitesAndValidateLegalEntity(
    tx: Prisma.TransactionClient,
    tenantId: string,
    sourceSiteId: string,
    targetSiteId: string,
  ) {
    await lockSitesAndAssertActive(tx, tenantId, [sourceSiteId, targetSiteId]);
    const sites = await tx.site.findMany({
      where: { tenant_id: tenantId, id: { in: [sourceSiteId, targetSiteId] } },
      select: { id: true, legal_entity_id: true },
    });
    if (
      sites.length !== 2 ||
      sites[0].legal_entity_id !== sites[1].legal_entity_id
    ) {
      throw new UnprocessableEntityException({
        code: 'VEHICLE_MOVE_LEGAL_ENTITY_MISMATCH',
        message:
          'Vehicle moves are allowed only between sites of the same legal entity',
      });
    }
  }

  private async lockVehicle(
    tx: Prisma.TransactionClient,
    tenantId: string,
    vehicleId: string,
  ): Promise<LockedVehicle> {
    // eslint-disable-next-line no-restricted-syntax -- row lock is required for vehicle move OCC
    const vehicles = await tx.$queryRaw<LockedVehicle[]>`
      SELECT v.id, v.location_id, v.site_id, v.inventory_role, v.stock_status
      FROM vehicles v
      WHERE v.tenant_id = ${tenantId} AND v.id = ${vehicleId}
      FOR UPDATE
    `;
    if (vehicles.length === 0) {
      throw new NotFoundException({
        code: 'VEHICLE_NOT_FOUND',
        message: `Vehicle ${vehicleId} not found`,
      });
    }
    return vehicles[0];
  }

  private async lockVehicleSales(
    tx: Prisma.TransactionClient,
    tenantId: string,
    vehicleId: string,
  ): Promise<void> {
    // eslint-disable-next-line no-restricted-syntax -- sale rows share vehicle ownership
    await tx.$queryRaw`
      SELECT id
      FROM vehicle_sales
      WHERE tenant_id = ${tenantId} AND vehicle_id = ${vehicleId}
      ORDER BY id
      FOR UPDATE
    `;
  }

  private assertMovableVehicle(
    vehicle: LockedVehicle,
    sourceSiteId: string,
    expectedLocationId: string,
  ) {
    if (!DEALER_ROLES.includes(vehicle.inventory_role)) {
      throw new UnprocessableEntityException({
        code: 'VEHICLE_NOT_DEALER_STOCK',
        message: 'Only dealer stock vehicles can be moved between sites',
      });
    }
    if (
      !vehicle.stock_status ||
      !PARKED_STOCK_STATUSES.includes(vehicle.stock_status)
    ) {
      throw new ConflictException({
        code: 'VEHICLE_SOLD_NOT_MOVABLE',
        message: 'SOLD vehicles cannot be moved',
      });
    }
    if (
      vehicle.site_id !== sourceSiteId ||
      vehicle.location_id !== expectedLocationId
    ) {
      throw new ConflictException({
        code: 'VEHICLE_LOCATION_CHANGED',
        message: 'Vehicle location changed concurrently. Please refresh.',
      });
    }
  }
}
