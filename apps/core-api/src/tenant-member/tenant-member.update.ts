import type { TenantMemberRole } from '@prisma/client';
import type { UpdateTenantMemberDto } from './dto/tenant-member.dto.js';

/** AUT-3326: only a sales member keeps the payment right, so a later role change cannot revive it. */
export function collectPaymentData(
  nextRole: TenantMemberRole,
  requested?: boolean,
) {
  if (nextRole !== 'SALES') return { can_collect_payment: false };
  // `@IsOptional` also lets `null` through; the column is not nullable.
  return typeof requested === 'boolean'
    ? { can_collect_payment: requested }
    : {};
}

function paymentRightChange(
  dto: UpdateTenantMemberDto,
  currentRole: TenantMemberRole,
) {
  if (dto.role === undefined && dto.canCollectPayment === undefined) return {};
  return collectPaymentData(dto.role ?? currentRole, dto.canCollectPayment);
}

export function buildMembershipUpdateData(
  dto: UpdateTenantMemberDto,
  currentRole: TenantMemberRole,
) {
  return {
    ...(dto.role !== undefined && { role: dto.role }),
    ...(dto.isActive !== undefined && { is_active: dto.isActive }),
    ...paymentRightChange(dto, currentRole),
  };
}

export function isSecuritySensitiveChange(
  currentRole: TenantMemberRole,
  dto: UpdateTenantMemberDto,
): boolean {
  return (
    (dto.role !== undefined && dto.role !== currentRole) ||
    dto.isActive === false
  );
}
