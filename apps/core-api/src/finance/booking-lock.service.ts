import { Injectable, NotFoundException } from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { type BookingLock, loadBookingLock } from './booking-lock.js';
import type { BookingLockQueryDto } from './dto/booking-lock.dto.js';
import { resolveLegalEntityId } from './legal-entity-finance-settings.helpers.js';

/**
 * AUT-4901: the days a date field may offer the caller. It only reads: every booking checks again under the row lock.
 */
@Injectable()
export class BookingLockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async forBooking(query: BookingLockQueryDto): Promise<BookingLock> {
    const tenantId = await this.tenantContext.getTenantId();
    const legalEntityId = await this.companyOf(tenantId, query);
    return loadBookingLock(this.prisma, tenantId, legalEntityId);
  }

  private async companyOf(
    tenantId: string,
    { invoiceId, vehiclePurchaseId }: BookingLockQueryDto,
  ): Promise<string | null> {
    if (invoiceId) {
      const invoice = await this.prisma.invoice.findFirst({
        where: { id: invoiceId, tenant_id: tenantId },
        select: { legal_entity_id: true },
      });
      if (!invoice) throw new NotFoundException('Invoice not found');
      return invoice.legal_entity_id;
    }
    if (vehiclePurchaseId) {
      const purchase = await this.prisma.vehiclePurchase.findFirst({
        where: {
          id: vehiclePurchaseId,
          tenant_id: tenantId,
          site_id: { in: await this.siteContext.listAuthorizedSiteIds() },
        },
        select: { site: { select: { legal_entity_id: true } } },
      });
      if (!purchase) throw new NotFoundException('Vehicle purchase not found');
      return purchase.site?.legal_entity_id ?? null;
    }
    const activeSite = (await this.siteContext.tryGetSite()) ?? null;
    return resolveLegalEntityId(this.prisma, tenantId, {
      siteId: activeSite?.id,
    });
  }
}
