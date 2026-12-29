import { NotFoundException } from '@nestjs/common';
import { exactPartWhere } from '../catalog/order-part-search.js';
import type { PrismaService } from '../prisma/prisma.service.js';

/** Lengths an EAN/GTIN can be printed with; a carton code is the EAN padded with leading zeros. */
const GTIN_LENGTHS = [8, 12, 13, 14];

/** The spellings of a numeric article code with and without leading zeros. */
export function gtinVariants(code: string): string[] {
  if (!/^\d{8,14}$/.test(code)) return [];
  const core = code.replace(/^0+/, '');
  return GTIN_LENGTHS.filter((length) => length >= core.length).map((length) =>
    core.padStart(length, '0'),
  );
}

/**
 * AUT-4097: names the article behind a scanned code that no line of the order matches, so the drawer can tell a
 * foreign part from an unknown code. Read only.
 */
export async function lookupPickScanCode(
  db: PrismaService,
  tenantId: string,
  siteId: string,
  orderId: string,
  code: string,
) {
  const order = await db.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: { id: true },
  });
  if (!order) {
    throw new NotFoundException(`Workshop order ${orderId} not found`);
  }
  const trimmed = code.trim();
  const item = await db.catalogItem.findFirst({
    where: {
      tenant_id: tenantId,
      OR: [exactPartWhere(trimmed), { ean: { in: gtinVariants(trimmed) } }],
    },
    orderBy: { sku: 'asc' },
    select: { name: true, brand: { select: { name: true } } },
  });
  return {
    part: item ? { name: item.name, brand: item.brand?.name ?? null } : null,
  };
}
