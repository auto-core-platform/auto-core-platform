import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';

/** AUT-3548: open stock-transfer reservations of one part at one site, per bin and transfer. */
export async function findTransferHolds(
  prisma: PrismaService,
  scope: { tenantId: string; siteId: string; itemId: string },
) {
  const rows = await prisma.stockTransferReservation.findMany({
    where: {
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      catalog_item_id: scope.itemId,
      released_at: null,
    },
    select: {
      location_id: true,
      transfer_id: true,
      quantity: true,
      transfer: { select: { transfer_number: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
  const byLocation = new Map<
    string,
    Array<{ transfer_id: string; transfer_number: string; quantity: number }>
  >();
  for (const row of rows) {
    const holds = byLocation.get(row.location_id) ?? [];
    const same = holds.find((hold) => hold.transfer_id === row.transfer_id);
    if (same) {
      same.quantity = new Prisma.Decimal(same.quantity)
        .add(row.quantity)
        .toNumber();
    } else {
      holds.push({
        transfer_id: row.transfer_id,
        transfer_number: row.transfer.transfer_number,
        quantity: row.quantity.toNumber(),
      });
    }
    byLocation.set(row.location_id, holds);
  }
  return byLocation;
}
