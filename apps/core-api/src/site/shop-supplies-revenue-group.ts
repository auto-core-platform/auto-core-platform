import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { LEGAL_ENTITY_ERROR_CODES } from './legal-entity.errors.js';

/**
 * AUT-3400: the surcharge stores a group name and the draft finds the group by it, so an unknown
 * name would silently book to the manual lines account. Blank clears the value.
 */
export async function assertShopSuppliesRevenueGroup(
  db: Pick<PrismaService, 'revenueGroup'>,
  tenantId: string,
  requested: string | null | undefined,
): Promise<void> {
  const name = requested?.trim();
  if (!name) return;
  const group = await db.revenueGroup.findFirst({
    where: { tenant_id: tenantId, name, is_active: true },
    select: { id: true },
  });
  if (group) return;
  throw new BadRequestException({
    code: LEGAL_ENTITY_ERROR_CODES.SHOP_SUPPLIES_REVENUE_GROUP_INVALID,
    message: 'Shop supplies revenue group must be an active revenue group.',
  });
}
