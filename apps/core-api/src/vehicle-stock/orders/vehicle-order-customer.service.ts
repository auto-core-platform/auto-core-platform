import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  VehicleOrderCustomerChangeKind,
  VehicleOrderSignature,
} from '@prisma/client';
import { findErasedCustomerIds } from '../../audit/audit-erased-customers.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { lockSingleTenantTableRow } from '../../purchase/purchase-lock.helpers.js';
import { findAuditActorId } from '../vehicle-sale.audit.js';
import { VehicleSaleService } from '../vehicle-sale.service.js';
import { assertDepositChecked, signedLocked } from './vehicle-order.rules.js';
import {
  assertEditable,
  changedMeanwhile,
  NO_CUSTOMER,
  VehicleOrderService,
} from './vehicle-order.service.js';
import type {
  SetVehicleOrderCustomerDto,
  VehicleOrderDetailDto,
} from './vehicle-order.dto.js';

type Tx = Prisma.TransactionClient;

/** AUT-4548: the customer's part of a vehicle order. */
@Injectable()
export class VehicleOrderCustomerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly orders: VehicleOrderService,
    private readonly sales: VehicleSaleService,
  ) {}

  /** Gives a stock order to a customer, or changes what was agreed. A signed price stays. */
  async setCustomer(
    id: string,
    dto: SetVehicleOrderCustomerDto,
  ): Promise<VehicleOrderDetailDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const current = await this.orders.findOne(id);
    assertEditable(current.status);
    if (current.customer_id && current.customer_id !== dto.customer_id) {
      throw new ConflictException({
        code: 'VEHICLE_ORDER_CUSTOMER_SET',
        message:
          'The order belongs to another customer. Record the withdrawal first.',
      });
    }
    const price = dto.agreed_price_gross;
    if (price === null || price === undefined) {
      throw new BadRequestException({
        code: 'VEHICLE_ORDER_PRICE_REQUIRED',
        message: 'A customer order needs the agreed price.',
      });
    }
    // The customer signed the price; the salesperson and the deposit note are not part of the signature.
    if (
      current.signature_state === VehicleOrderSignature.SIGNED &&
      price !== Number(current.agreed_price_gross)
    ) {
      throw signedLocked();
    }
    if (
      dto.seller_employee_id &&
      dto.seller_employee_id !== current.seller_employee_id
    ) {
      await this.sales.assertSellerEmployee(tenantId, dto.seller_employee_id);
    }
    await this.prisma.$transaction(async (tx) => {
      await this.lockCustomer(tx, tenantId, dto.customer_id);
      const result = await tx.vehicleOrder.updateMany({
        where: {
          id,
          tenant_id: tenantId,
          status: current.status,
          customer_id: current.customer_id,
          signature_state: current.signature_state,
        },
        data: {
          customer_id: dto.customer_id,
          agreed_price_gross: price,
          seller_employee_id: dto.seller_employee_id,
          deposit_note: dto.deposit_note,
        },
      });
      if (result.count === 0) throw changedMeanwhile();
      if (current.customer_id) return;
      await this.record(tx, tenantId, id, {
        customerId: dto.customer_id,
        kind: VehicleOrderCustomerChangeKind.ASSIGNED,
      });
    });
    return this.orders.findOne(id);
  }

  /** The supplier still delivers: the order becomes a stock order. The old customer stays in the history. */
  async withdraw(
    id: string,
    reason: string,
    depositChecked?: boolean,
  ): Promise<VehicleOrderDetailDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const { current, customerId } = await this.orders.findCustomerOrder(id);
    assertDepositChecked(current.deposit_note, depositChecked);
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.vehicleOrder.updateMany({
        where: {
          id,
          tenant_id: tenantId,
          status: current.status,
          customer_id: customerId,
        },
        data: NO_CUSTOMER,
      });
      if (result.count === 0) throw changedMeanwhile();
      await this.record(tx, tenantId, id, {
        customerId,
        kind: VehicleOrderCustomerChangeKind.WITHDRAWN,
        reason,
      });
    });
    return this.orders.findOne(id);
  }

  /** "Bestellung ändern": a signed order is opened again; it needs a new signature. */
  async reopen(id: string, reason: string): Promise<VehicleOrderDetailDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const { current, customerId } = await this.orders.findCustomerOrder(id);
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.vehicleOrder.updateMany({
        where: {
          id,
          tenant_id: tenantId,
          status: current.status,
          customer_id: customerId,
          signature_state: VehicleOrderSignature.SIGNED,
        },
        data: { signature_state: VehicleOrderSignature.REOPENED },
      });
      if (result.count === 0) {
        throw new ConflictException({
          code: 'VEHICLE_ORDER_NOT_SIGNED',
          message: 'The order is not signed.',
        });
      }
      await this.record(tx, tenantId, id, {
        customerId,
        kind: VehicleOrderCustomerChangeKind.REOPENED,
        reason,
      });
    });
    return this.orders.findOne(id);
  }

  /** The row lock makes an erasure or a merge of this customer wait, and lets this write see its result. */
  private async lockCustomer(tx: Tx, tenantId: string, customerId: string) {
    await lockSingleTenantTableRow(tx, 'customers', tenantId, customerId);
    const customer = await tx.customer.findFirst({
      where: { id: customerId, tenant_id: tenantId },
      select: { id: true },
    });
    if (!customer) {
      throw new NotFoundException({
        code: 'CUSTOMER_NOT_FOUND',
        message: `Customer ${customerId} not found`,
      });
    }
    const erased = await findErasedCustomerIds(tx, tenantId, [customerId]);
    if (erased.size > 0) {
      throw new ConflictException({
        code: 'VEHICLE_ORDER_CUSTOMER_ERASED',
        message: 'This customer was erased.',
      });
    }
  }

  private async record(
    tx: Tx,
    tenantId: string,
    orderId: string,
    change: {
      customerId: string;
      kind: VehicleOrderCustomerChangeKind;
      reason?: string;
    },
  ): Promise<void> {
    await tx.vehicleOrderCustomerChange.create({
      data: {
        tenant_id: tenantId,
        vehicle_order_id: orderId,
        customer_id: change.customerId,
        kind: change.kind,
        reason: change.reason ?? null,
        actor_user_id: await findAuditActorId(tx, this.tenantContext, tenantId),
      },
    });
  }
}
