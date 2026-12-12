import type { Prisma } from '@prisma/client';

export const TRANSFER_INCLUDE = {
  from_site: { select: { name: true } },
  to_site: { select: { name: true } },
  workshop_order: { select: { order_number: true } },
  lines: {
    orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
    // AUT-1679: part number + name travel with the line (joined with the
    // already tenant-scoped line rows: no catalog reload, no N+1).
    include: { catalog_item: { select: { sku: true, name: true } } },
  },
} satisfies Prisma.StockTransferInclude;
