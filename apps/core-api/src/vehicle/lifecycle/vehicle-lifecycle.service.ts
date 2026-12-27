import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  ImportEntityType,
  Prisma,
  VehicleInventoryRole,
  type VehicleDecommissionReason,
} from '@prisma/client';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { lockSingleTenantTableRow } from '../../purchase/purchase-lock.helpers.js';
import { clearRegistrationEvidenceForVehicle } from '../../registration-intake/registration-intake-evidence-cleanup.js';
import {
  findVehicleDeleteBlocker,
  type VehicleDeleteBlocker,
} from './vehicle-delete-blockers.js';

const DELETE_BLOCKED_MESSAGES: Record<VehicleDeleteBlocker, string> = {
  VEHICLE_DELETE_HAS_DOCUMENTS: 'The vehicle has documents.',
  VEHICLE_DELETE_HAS_ORDERS: 'The vehicle has orders or appointments.',
  VEHICLE_DELETE_HAS_TYRES: 'The vehicle has tyres.',
  VEHICLE_DELETE_HAS_HISTORY: 'The vehicle has history.',
};

function deleteBlocked(code: VehicleDeleteBlocker): ConflictException {
  return new ConflictException({
    code,
    message: DELETE_BLOCKED_MESSAGES[code],
  });
}

/**
 * Retiring, reactivating and deleting customer vehicles (AUT-3642). Dealer stock has its own lifecycle
 * (purchase, sale) and is refused here.
 */
@Injectable()
export class VehicleLifecycleService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
  ) {}

  async decommission(id: string, reason: VehicleDecommissionReason) {
    const tenantId = await this.tenantContext.getTenantId();
    await this.requireCustomerVehicle(this.prisma, tenantId, id);
    const { count } = await this.prisma.vehicle.updateMany({
      where: { id, tenant_id: tenantId, decommissioned_at: null },
      data: { decommissioned_at: new Date(), decommission_reason: reason },
    });
    if (count === 0) {
      throw new ConflictException({
        code: 'VEHICLE_ALREADY_DECOMMISSIONED',
        message: 'The vehicle is already decommissioned.',
      });
    }
    return this.state(tenantId, id);
  }

  async reactivate(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    await this.requireCustomerVehicle(this.prisma, tenantId, id);
    const { count } = await this.prisma.vehicle.updateMany({
      where: { id, tenant_id: tenantId, decommissioned_at: { not: null } },
      data: { decommissioned_at: null, decommission_reason: null },
    });
    if (count === 0) {
      throw new ConflictException({
        code: 'VEHICLE_NOT_DECOMMISSIONED',
        message: 'The vehicle is not decommissioned.',
      });
    }
    return this.state(tenantId, id);
  }

  async deletionCheck(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    return this.prisma.$transaction(async (tx) => {
      await this.requireCustomerVehicle(tx, tenantId, id);
      return { blocker: await findVehicleDeleteBlocker(tx, tenantId, id) };
    });
  }

  /** Current hand-entered parties are master data and go with the vehicle; anything else blocks. */
  async remove(id: string): Promise<void> {
    const tenantId = await this.tenantContext.getTenantId();
    await this.prisma.$transaction(async (tx) => {
      // Row lock: a new document referencing the vehicle waits until this transaction ends.
      await lockSingleTenantTableRow(tx, 'vehicles', tenantId, id);
      await this.requireCustomerVehicle(tx, tenantId, id);
      const blocker = await findVehicleDeleteBlocker(tx, tenantId, id);
      if (blocker) throw deleteBlocked(blocker);
      await clearRegistrationEvidenceForVehicle(tx, tenantId, id);
      await tx.externalIdMapping.deleteMany({
        where: {
          tenant_id: tenantId,
          entity_type: ImportEntityType.VEHICLE,
          entity_id: id,
        },
      });
      // Explicitly, not by cascade: only then the audit log records the removed Pickerl hide.
      await tx.pickerlHiddenVehicle.deleteMany({
        where: { tenant_id: tenantId, vehicle_id: id },
      });
      await tx.vehicleParty.deleteMany({
        where: { tenant_id: tenantId, vehicle_id: id },
      });
      await tx.vehicle.delete({ where: { id, tenant_id: tenantId } });
    });
  }

  private async requireCustomerVehicle(
    client: Pick<Prisma.TransactionClient, 'vehicle'>,
    tenantId: string,
    id: string,
  ): Promise<void> {
    const vehicle = await client.vehicle.findFirst({
      where: { id, tenant_id: tenantId },
      select: { inventory_role: true },
    });
    if (!vehicle) {
      throw new NotFoundException(`Vehicle with ID ${id} not found`);
    }
    if (vehicle.inventory_role !== VehicleInventoryRole.CUSTOMER) {
      throw new UnprocessableEntityException({
        code: 'VEHICLE_STOCK_LIFECYCLE',
        message: 'Dealer stock vehicles are managed in vehicle stock.',
      });
    }
  }

  private state(tenantId: string, id: string) {
    return this.prisma.vehicle.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
      select: {
        id: true,
        decommissioned_at: true,
        decommission_reason: true,
      },
    });
  }
}
