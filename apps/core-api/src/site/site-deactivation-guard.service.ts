import { Prisma } from '@prisma/client';
import { UnprocessableEntityException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { countParkedVehicles } from './site.helpers.js';
import { SALES_ORDER_CLOSED_STATUSES } from '../sales/helpers/sales-order-cancel.helpers.js';

type Client = PrismaService | Prisma.TransactionClient;

const SITE_DEACTIVATION_BLOCKED = 'SITE_DEACTIVATION_BLOCKED';

function blocked(message: string): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: SITE_DEACTIVATION_BLOCKED,
    message,
  });
}

/** Ruling 38/41: the work that keeps a site from being deactivated. */
export class SiteDeactivationGuardService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Takes the row lock of the active site by writing it (typed `updateMany`;
   * raw `FOR UPDATE` is banned by AUT-65), so a concurrent deactivation waits
   * for this transaction. Returns false when the site is not active in the tenant.
   */
  async lockActiveSite(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
  ) {
    const locked = await tx.site.updateMany({
      where: { id: siteId, tenant_id: tenantId, is_active: true },
      data: { is_active: true },
    });
    return locked.count === 1;
  }

  async guardSiteDeactivation(
    tenantId: string,
    siteId: string,
    client: Client = this.prisma,
  ) {
    const openSite = { tenant_id: tenantId, site_id: siteId };
    const [stockQty, parkedVehicles, openTransfers, openDocuments] =
      await Promise.all([
        client.inventoryStock.count({
          where: {
            tenant_id: tenantId,
            location: { site_id: siteId },
            OR: [
              { quantity_on_hand: { gt: 0 } },
              { quantity_reserved: { gt: 0 } },
            ],
          },
        }),
        countParkedVehicles(client, tenantId, siteId),
        client.stockTransfer.count({
          where: {
            tenant_id: tenantId,
            OR: [{ from_site_id: siteId }, { to_site_id: siteId }],
            status: { notIn: ['COMPLETED', 'REJECTED', 'CANCELLED'] },
          },
        }),
        this.countOpenDocuments(client, openSite),
      ]);

    if (openTransfers > 0) {
      throw blocked(
        'Cannot deactivate a site with open stock transfers. Complete, reject, or cancel them first.',
      );
    }
    if (openDocuments > 0) {
      throw blocked(
        'Cannot deactivate a site with open workshop, sales, purchase or vehicle documents. Finish or invoice them first.',
      );
    }
    if (stockQty > 0) {
      throw blocked(
        'Cannot deactivate a site with on-hand or reserved stock at its locations, including its in-transit location.',
      );
    }
    if (parkedVehicles > 0) {
      throw blocked(
        'Cannot deactivate a site with parked dealer vehicles on a lot at this site.',
      );
    }
  }

  private async countOpenDocuments(
    client: Client,
    where: { tenant_id: string; site_id: string },
  ) {
    const counts = await Promise.all([
      client.workshopOrder.count({
        where: { ...where, status: { notIn: ['INVOICED', 'CANCELLED'] } },
      }),
      client.salesOrder.count({
        // A rejected quote is closed: nothing can finish or remove it (AUT-3370).
        where: {
          ...where,
          status: { notIn: [...SALES_ORDER_CLOSED_STATUSES] },
        },
      }),
      client.purchaseOrder.count({
        where: { ...where, status: { notIn: ['COMPLETED', 'CANCELLED'] } },
      }),
      client.vehiclePurchase.count({
        where: { ...where, status: { notIn: ['RECEIVED', 'CANCELLED'] } },
      }),
      client.vehicleOrder.count({
        where: { ...where, status: { notIn: ['RECEIVED', 'CANCELLED'] } },
      }),
      client.vehicleSale.count({
        where: { ...where, status: { notIn: ['INVOICED', 'CANCELLED'] } },
      }),
    ]);
    return counts.reduce((sum, count) => sum + count, 0);
  }
}
