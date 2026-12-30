import { todayInViennaYmd } from '../vehicle/vehicle-valuation.util.js';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditLogAction,
  InvoiceTaxMode,
  VehicleSaleStatus,
  type Prisma,
} from '@prisma/client';
import type { SetInvoiceTaxCaseDto } from '../invoices/tax-case/dto/tax-case.dto.js';
import {
  assertTaxCaseAllowed,
  assertViesDateNotFuture,
  isTaxFreeCase,
  parseTaxCaseEvidence,
  type TaxCaseContext,
} from '../invoices/tax-case/tax-case.js';
import {
  taxCaseEvidenceOf,
  taxCaseView,
} from '../invoices/tax-case/tax-case-view.js';
import { openDownPaymentWhere } from '../invoices/down-payment-settlement.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { AuditService } from '../audit/audit.service.js';
import { RequestContextService } from '../common/services/request-context.service.js';
import { findAuditActorId } from './vehicle-sale.audit.js';
import { SALE_STATE_CHANGED_MESSAGE } from './vehicle-sale.guards.js';
import { assertNoExtraLines } from './lines/vehicle-sale-line.guards.js';
import { findSaleLines } from './lines/vehicle-sale-line.store.js';
import { assertWaiverApplicable, isStandardSale } from './vehicle-sale-tax.js';
import { VehicleSaleService } from './vehicle-sale.service.js';

/** AUT-4790: a down payment carries domestic VAT, so it has to be cancelled before the sale turns tax-free. */
async function assertNoOpenDownPayment(
  tx: Prisma.TransactionClient,
  tenantId: string,
  saleId: string,
) {
  const open = await tx.invoiceDownPayment.findFirst({
    where: openDownPaymentWhere(tenantId, { vehicle_sale_id: saleId }),
    select: { id: true },
  });
  if (open) {
    throw new ConflictException({
      code: 'DOWN_PAYMENT_BLOCKS_TAX_CASE',
      message:
        'Cancel the down payment invoice first, then set the tax-free case.',
    });
  }
}

/** AUT-3579: waiving the margin scheme for one draft sale, so the whole price is taxed; audited. */
@Injectable()
export class VehicleSaleTaxService {
  private readonly prisma: PrismaService;
  private readonly tenantContext: TenantContextService;
  private readonly siteContext: SiteContextService;
  private readonly sales: VehicleSaleService;
  private readonly auditService: AuditService;
  private readonly requestContext: RequestContextService;

  constructor(
    prisma: PrismaService,
    tenantContext: TenantContextService,
    siteContext: SiteContextService,
    sales: VehicleSaleService,
    auditService: AuditService,
    requestContext: RequestContextService,
  ) {
    this.prisma = prisma;
    this.tenantContext = tenantContext;
    this.siteContext = siteContext;
    this.sales = sales;
    this.auditService = auditService;
    this.requestContext = requestContext;
  }

  async setMarginWaiver(id: string, waived: boolean) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    await this.prisma.$transaction(async (tx) => {
      const sale = await tx.vehicleSale.findFirst({
        where: {
          id,
          tenant_id: tenantId,
          site_id: { in: siteIds },
          vehicle: { is: { tenant_id: tenantId } },
        },
        include: { vehicle: true },
      });
      if (!sale) {
        throw new NotFoundException({
          code: 'VEHICLE_SALE_NOT_FOUND',
          message: `Vehicle sale ${id} not found`,
        });
      }
      if (waived) {
        assertWaiverApplicable(sale.vehicle);
      }
      const updated = await tx.vehicleSale.updateMany({
        where: {
          id,
          tenant_id: tenantId,
          status: VehicleSaleStatus.DRAFT,
        },
        data: { margin_waived: waived },
      });
      if (updated.count === 0) {
        throw new ConflictException({
          code: 'VEHICLE_SALE_STATE_CHANGED',
          message: SALE_STATE_CHANGED_MESSAGE,
        });
      }
      // AUT-4545: back on the margin scheme a sale cannot keep lines with their own VAT. Checked under the row
      // lock of the update, so no line can be added meanwhile; the refusal rolls the update back.
      if (!waived && !isStandardSale(sale.vehicle, false)) {
        assertNoExtraLines(await findSaleLines(tx, tenantId, id));
      }
      await this.auditService.recordTenantMutation(
        {
          entityType: 'VehicleSale',
          entityId: id,
          action: AuditLogAction.UPDATE,
          actorUserId: await findAuditActorId(tx, this.tenantContext, tenantId),
          source: this.requestContext.getSource() ?? 'API',
          before: { margin_waived: sale.margin_waived },
          after: { margin_waived: waived },
          diff: { margin_waived: waived },
        },
        tx,
      );
    });
    return this.sales.findOne(id);
  }

  private async loadForTaxCase(db: Prisma.TransactionClient, id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    const sale = await db.vehicleSale.findFirst({
      where: {
        id,
        tenant_id: tenantId,
        site_id: { in: siteIds },
        vehicle: { is: { tenant_id: tenantId } },
      },
      include: {
        vehicle: true,
        customer: true,
        site: { select: { legal_entity: true } },
      },
    });
    if (!sale?.site) {
      throw new NotFoundException({
        code: 'VEHICLE_SALE_NOT_FOUND',
        message: `Vehicle sale ${id} not found`,
      });
    }
    const context: TaxCaseContext = {
      kind: 'VEHICLE_SALE',
      taxMode: isStandardSale(sale.vehicle, sale.margin_waived)
        ? InvoiceTaxMode.STANDARD
        : InvoiceTaxMode.MARGIN_SCHEME,
      seller: sale.site.legal_entity,
      customer: sale.customer,
      vehicle: sale.vehicle,
      on: new Date(),
    };
    return { tenantId, sale, context };
  }

  async getTaxCase(id: string) {
    const { sale, context } = await this.loadForTaxCase(this.prisma, id);
    return taxCaseView(
      sale.tax_case,
      context,
      parseTaxCaseEvidence(sale.tax_case_evidence, context.customer.vat_id),
    );
  }

  async setTaxCase(id: string, dto: SetInvoiceTaxCaseDto) {
    await this.prisma.$transaction(async (tx) => {
      const { tenantId, sale, context } = await this.loadForTaxCase(tx, id);
      assertTaxCaseAllowed(dto.taxCase, context, {});
      assertViesDateNotFuture(dto.viesCheckedOn, todayInViennaYmd());
      const evidence = taxCaseEvidenceOf(dto, context.customer.vat_id);
      const updated = await tx.vehicleSale.updateMany({
        where: { id, tenant_id: tenantId, status: VehicleSaleStatus.DRAFT },
        data: { tax_case: dto.taxCase, tax_case_evidence: evidence },
      });
      if (updated.count === 0) {
        throw new ConflictException({
          code: 'VEHICLE_SALE_STATE_CHANGED',
          message: SALE_STATE_CHANGED_MESSAGE,
        });
      }
      // Checked under the row lock of the update, which a new down payment waits for too.
      if (isTaxFreeCase(dto.taxCase)) {
        await assertNoOpenDownPayment(tx, tenantId, id);
      }
      await this.auditService.recordTenantMutation(
        {
          entityType: 'VehicleSale',
          entityId: id,
          action: AuditLogAction.UPDATE,
          actorUserId: await findAuditActorId(tx, this.tenantContext, tenantId),
          source: this.requestContext.getSource() ?? 'API',
          before: { tax_case: sale.tax_case },
          after: { tax_case: dto.taxCase },
          diff: { tax_case: dto.taxCase },
        },
        tx,
      );
    });
    return this.getTaxCase(id);
  }
}
