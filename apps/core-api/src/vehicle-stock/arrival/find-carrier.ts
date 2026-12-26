import { UnprocessableEntityException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service.js';

/** The carrier chosen for a check or a claim; null without a choice, 422 for a vendor that is not the tenant's. */
export async function findCarrier(
  prisma: PrismaService,
  tenantId: string,
  vendorId: string | null | undefined,
) {
  if (!vendorId) return null;
  const vendor = await prisma.vendor.findFirst({
    where: { id: vendorId, tenant_id: tenantId },
    select: { id: true, claim_follow_up_days: true },
  });
  if (!vendor) {
    throw new UnprocessableEntityException({
      code: 'VEHICLE_ARRIVAL_CARRIER_NOT_FOUND',
      message: 'Carrier not found',
    });
  }
  return vendor;
}
