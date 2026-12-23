import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { runSerializableWithRetry } from '../hr/hr-serializable-retry.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { UpdateRevenueGroupDto } from './dto/update-revenue-group.dto.js';
import { REVENUE_GROUP_COUNTS } from './revenue-group.mapper.js';

/**
 * Serializable with retry: under READ COMMITTED two parallel switches would both clear
 * the old default and leave two, or a deactivation would slip past the default check.
 */
export function runRevenueGroupWrite<T>(
  prisma: PrismaService,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return runSerializableWithRetry(
    () =>
      prisma.$transaction(work, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      }),
    3,
    'Revenue group was changed concurrently, please retry',
  );
}

export async function clearDefaultRevenueGroup(
  tx: Prisma.TransactionClient,
  tenantId: string,
): Promise<void> {
  await tx.revenueGroup.updateMany({
    where: { tenant_id: tenantId, is_default: true },
    data: { is_default: false },
  });
}

function assertDefaultStaysActive(
  existing: { is_default: boolean; is_active: boolean },
  data: UpdateRevenueGroupDto,
): void {
  const isDefault = data.is_default ?? existing.is_default;
  const isActive = data.is_active ?? existing.is_active;
  if (!isDefault || isActive) return;
  throw new ConflictException(
    data.is_default
      ? 'An inactive revenue group cannot become the default'
      : 'The default revenue group cannot be deactivated',
  );
}

export async function writeRevenueGroupUpdate(
  tx: Prisma.TransactionClient,
  tenantId: string,
  id: number,
  data: UpdateRevenueGroupDto,
) {
  const existing = await tx.revenueGroup.findFirst({
    where: { id, tenant_id: tenantId },
    select: { id: true, is_default: true, is_active: true },
  });
  if (!existing) {
    throw new NotFoundException(`Revenue group with ID ${id} not found`);
  }
  assertDefaultStaysActive(existing, data);
  const switchesDefault = data.is_default === true && !existing.is_default;
  if (switchesDefault) await clearDefaultRevenueGroup(tx, tenantId);
  return tx.revenueGroup.update({
    where: { id: existing.id, tenant_id: tenantId },
    data: {
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.account_number !== undefined
        ? { account_number: data.account_number }
        : {}),
      ...(data.is_active !== undefined ? { is_active: data.is_active } : {}),
      ...(switchesDefault ? { is_default: true } : {}),
    },
    include: REVENUE_GROUP_COUNTS,
  });
}
