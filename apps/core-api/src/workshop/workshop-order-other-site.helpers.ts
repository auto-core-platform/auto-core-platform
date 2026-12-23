import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';

/**
 * The 404 for an order that is not at the active site (AUT-4020). It names the site only when the order is in the
 * caller's tenant at one of the sites they may activate; every other case stays a plain "not found".
 */
export async function workshopOrderNotFound(
  prisma: PrismaService,
  scope: { tenantId: string; siteId: string; id: string },
  listAuthorizedSiteIds: () => Promise<string[]>,
): Promise<NotFoundException> {
  const { tenantId, siteId, id } = scope;
  const message = `Workshop order ${id} not found`;
  const otherSiteIds = (await listAuthorizedSiteIds()).filter(
    (authorized) => authorized !== siteId,
  );
  if (otherSiteIds.length === 0) return new NotFoundException(message);

  const elsewhere = await prisma.workshopOrder.findFirst({
    where: { id, tenant_id: tenantId, site_id: { in: otherSiteIds } },
    select: { site: { select: { id: true, name: true } } },
  });
  if (!elsewhere?.site) return new NotFoundException(message);

  return new NotFoundException({
    code: 'WORKSHOP_ORDER_AT_OTHER_SITE',
    message,
    siteId: elsewhere.site.id,
    siteName: elsewhere.site.name,
  });
}
