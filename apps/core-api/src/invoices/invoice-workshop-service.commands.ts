import { EInvoiceIssuanceService } from '../e-invoice/e-invoice-issuance.service.js';
import { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { FinanceService } from '../finance/finance.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import type { UpdateInvoiceDiscountsDto } from './dto/update-invoice-discounts.dto.js';
import { executeCreateDraftInvoice } from './invoice-split-creation.helpers.js';
import { executeUpdateInvoiceDiscounts } from './invoice-discount.helpers.js';
import {
  executeDiscardDraftInvoice,
  executeRegenerateDraftInvoice,
} from './invoice-draft-staleness.helpers.js';
import { executeIssueInvoice } from './invoice-issue.helpers.js';
import { InvoiceSnapshotCommitService } from './invoice-snapshot-commit.service.js';
import {
  assertRequiredStringId,
  resolveWorkshopInvoiceDraftScope,
  runInvoiceTenantTransaction,
} from './invoice-service-scope.helpers.js';

import type { IssueInvoiceDto } from './dto/issue-invoice.dto.js';

export type InvoicesServiceDeps = {
  tenantContext: TenantContextService;
  siteContext: SiteContextService;
  financeService: FinanceService;
  snapshotCommitService: InvoiceSnapshotCommitService;
  auditService: AuditService;
  prisma: PrismaService;
  domainEventStore: DomainEventStoreService;
  eInvoiceIssuance: EInvoiceIssuanceService;
};

export async function createWorkshopDraftInvoice(
  deps: InvoicesServiceDeps,
  orderId: string,
  estimateOverrideReason?: string,
  recallBillingConfirmed?: boolean,
) {
  assertRequiredStringId(orderId, 'Workshop order ID');
  const { tenantId, siteId } = await resolveWorkshopInvoiceDraftScope(deps);
  const authUser = deps.tenantContext.getAuthenticatedUser?.();
  return executeCreateDraftInvoice(
    deps.prisma,
    tenantId,
    siteId,
    {
      workshopOrderId: orderId,
      estimateOverrideReason,
      recallBillingConfirmed,
    },
    { userId: authUser?.userId, email: authUser?.email, role: authUser?.role },
  );
}

export async function issueTenantInvoice(
  deps: InvoicesServiceDeps,
  targetInvoiceId: string,
  override?: IssueInvoiceDto,
) {
  assertRequiredStringId(targetInvoiceId, 'Invoice ID');
  const authUser = deps.tenantContext.getAuthenticatedUser?.();
  const authorizedSiteIds = await deps.siteContext.listAuthorizedSiteIds();
  const tenantId = await deps.tenantContext.getTenantId();
  return deps.eInvoiceIssuance.run(
    deps.eInvoiceIssuance.draftCandidate(
      tenantId,
      targetInvoiceId,
      authorizedSiteIds,
    ),
    (preflight) =>
      runInvoiceTenantTransaction(
        deps.prisma,
        deps.tenantContext,
        (transactionClient, scopedTenantId) =>
          executeIssueInvoice(transactionClient, {
            authorizedSiteIds,
            tenantId: scopedTenantId,
            invoiceId: targetInvoiceId,
            snapshotCommit: deps.snapshotCommitService,
            override,
            userRole: authUser?.role,
            userId: authUser?.userId,
            auditService: deps.auditService,
            domainEventStore: deps.domainEventStore,
            eInvoicePreflight: preflight,
          }),
      ),
  );
}

export async function regenerateTenantInvoiceDraft(
  deps: InvoicesServiceDeps,
  targetInvoiceId: string,
  recallBillingConfirmed?: boolean,
) {
  assertRequiredStringId(targetInvoiceId, 'Invoice ID');
  const authorizedSiteIds = await deps.siteContext.listAuthorizedSiteIds();
  return runInvoiceTenantTransaction(
    deps.prisma,
    deps.tenantContext,
    (transactionClient, scopedTenantId) =>
      executeRegenerateDraftInvoice(transactionClient, {
        tenantId: scopedTenantId,
        invoiceId: targetInvoiceId,
        authorizedSiteIds,
        recallBillingConfirmed,
      }),
  );
}

export async function discardTenantInvoiceDraft(
  deps: InvoicesServiceDeps,
  targetInvoiceId: string,
) {
  assertRequiredStringId(targetInvoiceId, 'Invoice ID');
  const authorizedSiteIds = await deps.siteContext.listAuthorizedSiteIds();
  return runInvoiceTenantTransaction(
    deps.prisma,
    deps.tenantContext,
    (transactionClient, scopedTenantId) =>
      executeDiscardDraftInvoice(transactionClient, {
        authorizedSiteIds,
        tenantId: scopedTenantId,
        invoiceId: targetInvoiceId,
      }),
  );
}

export async function updateTenantInvoiceDiscounts(
  deps: InvoicesServiceDeps,
  targetInvoiceId: string,
  dto: UpdateInvoiceDiscountsDto,
) {
  assertRequiredStringId(targetInvoiceId, 'Invoice ID');
  const siteId = await deps.siteContext.getSiteId();
  return runInvoiceTenantTransaction(
    deps.prisma,
    deps.tenantContext,
    (transactionClient, scopedTenantId) =>
      executeUpdateInvoiceDiscounts(transactionClient, {
        tenantId: scopedTenantId,
        siteId,
        invoiceId: targetInvoiceId,
        dto,
        auditService: deps.auditService,
        tenantContext: deps.tenantContext,
      }),
  );
}

@Injectable()
export class InvoicesService {
  constructor(
    private readonly tenantContext: TenantContextService,
    private readonly snapshotCommitService: InvoiceSnapshotCommitService,
    private readonly siteContext: SiteContextService,
    private readonly financeService: FinanceService,
    private readonly auditService: AuditService,
    private readonly prisma: PrismaService,
    private readonly domainEventStore: DomainEventStoreService,
    private readonly eInvoiceIssuance: EInvoiceIssuanceService,
  ) {}

  createDraftInvoice(
    orderId: string,
    estimateOverrideReason?: string,
    recallBillingConfirmed?: boolean,
  ) {
    return createWorkshopDraftInvoice(
      this.deps(),
      orderId,
      estimateOverrideReason,
      recallBillingConfirmed,
    );
  }

  issueInvoice(targetInvoiceId: string, override?: IssueInvoiceDto) {
    return issueTenantInvoice(this.deps(), targetInvoiceId, override);
  }

  regenerateDraft(targetInvoiceId: string, recallBillingConfirmed?: boolean) {
    return regenerateTenantInvoiceDraft(
      this.deps(),
      targetInvoiceId,
      recallBillingConfirmed,
    );
  }

  discardDraft(targetInvoiceId: string) {
    return discardTenantInvoiceDraft(this.deps(), targetInvoiceId);
  }

  updateDiscounts(targetInvoiceId: string, dto: UpdateInvoiceDiscountsDto) {
    return updateTenantInvoiceDiscounts(this.deps(), targetInvoiceId, dto);
  }

  private deps(): InvoicesServiceDeps {
    return {
      tenantContext: this.tenantContext,
      snapshotCommitService: this.snapshotCommitService,
      siteContext: this.siteContext,
      financeService: this.financeService,
      auditService: this.auditService,
      prisma: this.prisma,
      domainEventStore: this.domainEventStore,
      eInvoiceIssuance: this.eInvoiceIssuance,
    };
  }
}
