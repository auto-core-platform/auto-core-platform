import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditLogAction, InvoiceStatus, type Prisma } from '@prisma/client';
import { AuditService } from '../../audit/audit.service.js';
import { invoiceNotDraft } from '../../common/errors/invoice-state-errors.js';
import { RequestContextService } from '../../common/services/request-context.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import type { SetInvoiceTaxCaseDto } from './dto/tax-case.dto.js';
import { assertTaxCaseAllowed, parseTaxCaseEvidence } from './tax-case.js';
import { loadTaxCaseContext } from './tax-case-context.js';
import { taxCaseEvidenceOf, taxCaseView } from './tax-case-view.js';

/** AUT-3330: the Steuerfall of a sales or workshop invoice draft. */
@Injectable()
export class InvoiceTaxCaseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly auditService: AuditService,
    private readonly requestContext: RequestContextService,
  ) {}

  private async load(db: Prisma.TransactionClient, id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    const invoice = await db.invoice.findFirst({
      where: { id, tenant_id: tenantId, site_id: { in: siteIds } },
      include: {
        items: true,
        customer: true,
        vehicle: true,
        site: { select: { legal_entity: true } },
      },
    });
    if (!invoice?.site) {
      throw new NotFoundException('Invoice not found');
    }
    const context = await loadTaxCaseContext(
      db,
      tenantId,
      invoice,
      invoice.site.legal_entity,
      new Date(),
    );
    return { tenantId, invoice, context };
  }

  async get(id: string) {
    const { invoice, context } = await this.load(this.prisma, id);
    return taxCaseView(
      invoice.tax_case,
      context,
      parseTaxCaseEvidence(invoice.tax_case_evidence),
    );
  }

  async set(id: string, dto: SetInvoiceTaxCaseDto) {
    await this.prisma.$transaction(async (tx) => {
      const { tenantId, invoice, context } = await this.load(tx, id);
      const evidence = taxCaseEvidenceOf(dto);
      assertTaxCaseAllowed(dto.taxCase, context, evidence);
      const updated = await tx.invoice.updateMany({
        where: { id, tenant_id: tenantId, status: InvoiceStatus.DRAFT },
        data: { tax_case: dto.taxCase, tax_case_evidence: evidence },
      });
      if (updated.count === 0) throw invoiceNotDraft();
      const user = this.tenantContext.getAuthenticatedUser?.();
      const actor = user?.userId
        ? await tx.user.findFirst({
            where: { firebaseUid: user.userId },
            select: { id: true },
          })
        : null;
      await this.auditService.recordTenantMutation(
        {
          entityType: 'Invoice',
          entityId: invoice.id,
          action: AuditLogAction.UPDATE,
          actorUserId: actor?.id ?? null,
          source: this.requestContext.getSource() ?? 'API',
          before: { tax_case: invoice.tax_case },
          after: { tax_case: dto.taxCase },
          diff: { tax_case: dto.taxCase },
        },
        tx,
      );
    });
    return this.get(id);
  }
}
