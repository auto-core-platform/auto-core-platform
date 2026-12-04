import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  AuditLogAction,
  CustomerBlockLevel,
  TenantMemberRole,
  type Prisma,
} from '@prisma/client';
import type { AuditService } from '../audit/audit.service.js';
import type { CustomerBlockOverrideDto } from '../common/dto/customer-block-override.dto.js';

export type CustomerBlockAction = 'INVOICING' | 'ORDERS';

export interface CustomerBlockSubject {
  id: string;
  block_level?: CustomerBlockLevel | null;
  block_reason?: string | null;
}

export function assertCanEditCustomerBlock(role?: string | null): void {
  if (role !== TenantMemberRole.OWNER && role !== TenantMemberRole.ADMIN) {
    throw new ForbiddenException({
      code: 'CUSTOMER_BLOCK_FORBIDDEN',
      message: 'Only OWNER or ADMIN can change customer block settings.',
    });
  }
}

export function resolveCustomerBlockUpdate(
  dto: { block_level?: CustomerBlockLevel; block_reason?: string | null },
  role?: string | null,
): { block_reason?: string | null } {
  if (dto.block_level === undefined && dto.block_reason === undefined) {
    return {};
  }
  assertCanEditCustomerBlock(role);
  if (
    dto.block_level === CustomerBlockLevel.NONE &&
    dto.block_reason === undefined
  ) {
    return { block_reason: null };
  }
  return {};
}

export function isCustomerBlockedForAction(
  blockLevel: CustomerBlockLevel | null | undefined,
  action: CustomerBlockAction,
): boolean {
  if (!blockLevel || blockLevel === CustomerBlockLevel.NONE) {
    return false;
  }
  if (action === 'INVOICING') {
    return (
      blockLevel === CustomerBlockLevel.INVOICING ||
      blockLevel === CustomerBlockLevel.ALL
    );
  }
  return blockLevel === CustomerBlockLevel.ALL;
}

export function assertValidCustomerBlockOverrideRequest(params: {
  override?: CustomerBlockOverrideDto;
  userRole?: string | null;
}): string | null {
  const { override, userRole } = params;
  const wantsOverride =
    override?.overrideCustomerBlock === true ||
    override?.blockOverrideReason !== undefined;
  if (!wantsOverride) {
    return null;
  }
  if (userRole !== TenantMemberRole.OWNER) {
    throw new ForbiddenException({
      code: 'CUSTOMER_BLOCK_OVERRIDE_FORBIDDEN',
      message: 'Only an OWNER can override a customer block.',
    });
  }
  const trimmedReason = override?.blockOverrideReason?.trim() ?? '';
  if (!trimmedReason) {
    throw new BadRequestException({
      code: 'CUSTOMER_BLOCK_OVERRIDE_REASON_REQUIRED',
      message: 'A reason is required to override a customer block.',
    });
  }
  return trimmedReason;
}

export async function assertCustomerNotBlocked(params: {
  customer: CustomerBlockSubject;
  action: CustomerBlockAction;
  override?: CustomerBlockOverrideDto;
  userRole?: string | null;
  userId?: string | null;
  auditService?: AuditService;
  tx?: Prisma.TransactionClient;
  targetEntityType: string;
  targetEntityId: string;
  auditAction?: AuditLogAction;
}): Promise<void> {
  const {
    customer,
    action,
    override,
    userRole,
    userId,
    auditService,
    tx,
    targetEntityType,
    targetEntityId,
    auditAction = AuditLogAction.UPDATE,
  } = params;

  const overrideReason = assertValidCustomerBlockOverrideRequest({
    override,
    userRole,
  });

  if (!isCustomerBlockedForAction(customer.block_level, action)) {
    return;
  }

  if (overrideReason) {
    if (auditService) {
      await auditService.recordTenantMutation(
        {
          entityType: targetEntityType,
          entityId: targetEntityId,
          action: auditAction,
          actorUserId: userId ?? null,
          source: 'customer_block_override',
          after: {
            customer_id: customer.id,
            block_level: customer.block_level,
            block_reason: customer.block_reason ?? null,
            override_reason: overrideReason,
          },
        },
        tx,
      );
    }
    return;
  }

  if (action === 'INVOICING') {
    throw new BadRequestException({
      code: 'CUSTOMER_BLOCKED_INVOICING',
      message: 'Customer is blocked for invoicing.',
      params: {
        blockLevel: customer.block_level,
        blockReason: customer.block_reason ?? '',
      },
    });
  }

  throw new BadRequestException({
    code: 'CUSTOMER_BLOCKED_ORDERS',
    message: 'Customer is blocked for new orders and estimates.',
    params: {
      blockLevel: customer.block_level,
      blockReason: customer.block_reason ?? '',
    },
  });
}
