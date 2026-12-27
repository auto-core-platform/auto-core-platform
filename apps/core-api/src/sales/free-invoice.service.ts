import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InvoiceStatus, Prisma, SalesOrderStatus } from '@prisma/client';

import { TenantContextService } from '../common/services/tenant-context.service.js';
import { liftCustomerLegacyRestrictionIfPresent } from '../customer/customer-legacy-restriction.js';
import { FinanceService } from '../finance/finance.service.js';
import { showPartsDiscount } from '../parts-pricing/parts-pricing.load.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockSitesAndAssertActive } from '../site/document-retarget.helpers.js';
import { SiteContextService } from '../site/site-context.service.js';
import { buildInvoiceDueDate } from './helpers/invoice-line-items.helpers.js';
import { assertCustomerBelongsToTenant } from './helpers/sales-tenant-validation.helpers.js';

/**
 * AUT-3333: an invoice without an order ("Freie Rechnung"). The sales invoice flow needs a source
 * order, so an empty, hidden one is created with the draft. Issue, numbering and tax are unchanged.
 */
@Injectable()
export class FreeInvoiceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly financeService: FinanceService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async createDraft(customerId: string): Promise<{ id: string }> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    await this.financeService.validateTransactionDate(new Date());
    await assertCustomerBelongsToTenant(this.prisma, customerId, tenantId);
    const printDiscount = await showPartsDiscount(
      this.prisma,
      tenantId,
      customerId,
    );

    return this.prisma.$transaction(async (tx) => {
      await lockSitesAndAssertActive(tx, tenantId, [siteId]);
      const site = await tx.site.findFirstOrThrow({
        where: { id: siteId, tenant_id: tenantId },
        select: { legal_entity_id: true },
      });
      await liftCustomerLegacyRestrictionIfPresent(tx, {
        tenantId,
        customerId,
        source: 'invoice.free_draft',
        reason: 'NEW_INTERACTION',
      });

      const order = await tx.salesOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          // Never shown, and takes no number from the sales order sequence.
          order_number: `FREE-${randomUUID()}`,
          customer_id: customerId,
          status: SalesOrderStatus.CONFIRMED,
          total_amount: new Prisma.Decimal(0),
          show_parts_discount: printDiscount,
          invoice_only: true,
        },
        select: { id: true },
      });
      return tx.invoice.create({
        data: {
          tenant_id: tenantId,
          customer_id: customerId,
          sales_order_id: order.id,
          show_parts_discount: printDiscount,
          site_id: siteId,
          legal_entity_id: site.legal_entity_id,
          currency: 'EUR',
          status: InvoiceStatus.DRAFT,
          due_date: buildInvoiceDueDate(),
          total_net: new Prisma.Decimal(0),
          total_tax: new Prisma.Decimal(0),
          total_gross: new Prisma.Decimal(0),
        },
        select: { id: true },
      });
    });
  }
}
