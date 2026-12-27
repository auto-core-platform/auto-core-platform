import { ConflictException } from '@nestjs/common';
import { Prisma, VehicleSaleStatus } from '@prisma/client';
import { customerDisplayName } from './vehicle-reservation.js';

/** List-only filter value: stock cars with an open sale draft; never a stored vehicle status. */
export const SALE_DRAFT_FILTER = 'SALE_DRAFT';

/** The car's open sale drafts at its site, newest first, with the buyer's name. */
export function openSaleDraftsSelect(tenantId: string, siteId: string) {
  return {
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      status: VehicleSaleStatus.DRAFT,
    },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      sale_number: true,
      customer: {
        select: { first_name: true, last_name: true, company_name: true },
      },
    },
  } satisfies Prisma.Vehicle$salesArgs;
}

/** AUT-3581: a second draft for the same car only on request. Call with the vehicle row locked. */
export async function assertNoOpenDraft(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  vehicleId: string,
): Promise<void> {
  const open = await tx.vehicleSale.findFirst({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      vehicle_id: vehicleId,
      status: VehicleSaleStatus.DRAFT,
    },
    orderBy: { createdAt: 'desc' },
    select: {
      sale_number: true,
      customer: {
        select: { first_name: true, last_name: true, company_name: true },
      },
    },
  });
  if (!open) return;
  const customerName = customerDisplayName(open.customer) ?? '';
  throw new ConflictException({
    code: 'VEHICLE_SALE_DRAFT_EXISTS',
    message: `The vehicle already has the sale draft ${open.sale_number}.`,
    saleNumber: open.sale_number,
    customerName,
  });
}
