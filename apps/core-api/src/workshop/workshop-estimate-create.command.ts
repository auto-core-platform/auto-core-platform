import { ConflictException } from '@nestjs/common';
import { AuditLogAction, WorkshopEstimateStatus } from '@prisma/client';
import type { Prisma } from '@prisma/client';
import type { AuditService } from '../audit/audit.service.js';
import type { CustomerBlockOverrideDto } from '../common/dto/customer-block-override.dto.js';
import { assertCustomerNotBlocked } from '../customer/customer-block.helpers.js';
import {
  calendarYearInVienna,
  generateWorkshopEstimateNumber,
} from './workshop-estimate-number.helpers.js';
import { loadOrderForWrite } from './workshop-estimate-order-access.js';
import type { EstimateScope } from './workshop-estimate-scope.js';

export interface EstimateCreateBlockContext {
  override?: CustomerBlockOverrideDto;
  userRole?: string | null;
  userId?: string | null;
  auditService?: AuditService;
  /** AUT-2539: the customer asked for the estimate; defaults to true. */
  requestedByCustomer?: boolean;
}

export async function createEstimateForOrderInTx(
  tx: Prisma.TransactionClient,
  scope: EstimateScope,
  orderId: string,
  blockContext?: EstimateCreateBlockContext,
): Promise<string> {
  const order = await loadOrderForWrite(tx, scope, orderId);
  const existing = await tx.workshopEstimate.findFirst({
    where: { tenant_id: scope.tenantId, workshop_order_id: orderId },
    select: { id: true },
  });
  if (existing) {
    throw new ConflictException({
      code: 'ESTIMATE_ALREADY_EXISTS',
      message:
        'This workshop order already has an estimate. Create a revision instead.',
    });
  }

  const customer = order.customer;

  if (customer) {
    await assertCustomerNotBlocked({
      customer,
      action: 'ORDERS',
      override: blockContext?.override,
      userRole: blockContext?.userRole,
      userId: blockContext?.userId,
      targetEntityType: 'WorkshopEstimate',
      targetEntityId: orderId,
    });
  }

  const year = calendarYearInVienna(new Date());
  const estimateNumber = await generateWorkshopEstimateNumber(
    tx,
    scope.tenantId,
    year,
  );
  const created = await tx.workshopEstimate.create({
    data: {
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      workshop_order_id: orderId,
      estimate_number: estimateNumber,
      year,
      requested_by_customer: blockContext?.requestedByCustomer ?? true,
      versions: {
        create: {
          version: 1,
          status: WorkshopEstimateStatus.DRAFT,
        },
      },
    },
    select: { id: true },
  });

  if (customer) {
    await assertCustomerNotBlocked({
      customer,
      action: 'ORDERS',
      override: blockContext?.override,
      userRole: blockContext?.userRole,
      userId: blockContext?.userId,
      auditService: blockContext?.auditService,
      tx,
      targetEntityType: 'WorkshopEstimate',
      targetEntityId: created.id,
      auditAction: AuditLogAction.CREATE,
    });
  }

  return created.id;
}
