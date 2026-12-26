import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PaymentMethod, VehicleDepositStatus } from '@prisma/client';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { usesAcpRegister } from '../../site/fiscal-mode.validation.js';
import type { PayBackMethod } from '../../vehicle-stock/vehicle-deposit.js';
import { loadMemberSiteIds } from './member-site-ids.js';
import type { OpenVehicleDepositsDto } from './vehicle-deposits.dto.js';

const CUSTOMER_SELECT = {
  first_name: true,
  last_name: true,
  company_name: true,
} as const;

/** Deposits the dealer holds that no invoice has taken yet (AUT-4444). */
@Injectable()
export class VehicleDepositsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  /** Pays a deposit kept as customer credit back to the customer; only once, and only from that state. */
  async payBack(id: string, method: PayBackMethod): Promise<void> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await loadMemberSiteIds(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const actor = await this.prisma.tenantMember.findFirst({
      where: {
        tenant_id: tenantId,
        user: {
          firebaseUid: this.tenantContext.getAuthenticatedUser()?.userId ?? '',
        },
      },
      select: { user_id: true },
    });
    const inScope = { id, tenant_id: tenantId, site_id: { in: siteIds } };
    const { count } = await this.prisma.vehicleDeposit.updateMany({
      where: { ...inScope, status: VehicleDepositStatus.CUSTOMER_CREDIT },
      data: {
        status: VehicleDepositStatus.PAID_BACK,
        paid_back_method: method,
        resolved_at: new Date(),
        resolved_by_user_id: actor?.user_id ?? null,
      },
    });
    if (count === 1) return;
    const existing = await this.prisma.vehicleDeposit.findFirst({
      where: inScope,
      select: { id: true },
    });
    if (!existing) throw new NotFoundException();
    throw new ConflictException('This deposit is not kept as customer credit');
  }

  async listOpen(): Promise<OpenVehicleDepositsDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await loadMemberSiteIds(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const rows = await this.prisma.vehicleDeposit.findMany({
      where: {
        tenant_id: tenantId,
        site_id: { in: siteIds },
        status: {
          in: [VehicleDepositStatus.HELD, VehicleDepositStatus.CUSTOMER_CREDIT],
        },
      },
      orderBy: [{ received_on: 'asc' }, { id: 'asc' }],
      include: {
        customer: { select: CUSTOMER_SELECT },
        site: { select: { legal_entity: { select: { rksv_mode: true } } } },
        vehicle: { select: { make: true, model: true, plate: true } },
        received_by: {
          select: { firstName: true, lastName: true, email: true },
        },
      },
    });
    return {
      items: rows.map((row) => ({
        id: row.id,
        vehicleId: row.vehicle_id,
        vehicleLabel: [row.vehicle.make, row.vehicle.model, row.vehicle.plate]
          .filter(Boolean)
          .join(' '),
        customerId: row.customer_id,
        customerName:
          row.customer.company_name ||
          `${row.customer.first_name} ${row.customer.last_name}`.trim(),
        amount: row.amount.toFixed(2),
        method: row.method,
        receivedOn: row.received_on.toISOString().slice(0, 10),
        receivedByName: row.received_by
          ? [row.received_by.firstName, row.received_by.lastName]
              .filter(Boolean)
              .join(' ') || row.received_by.email
          : null,
        status: row.status,
        outsideRegister:
          row.method !== null &&
          row.method !== PaymentMethod.BANK_TRANSFER &&
          usesAcpRegister(row.site.legal_entity.rksv_mode),
      })),
    };
  }
}
