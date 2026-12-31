import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../../audit/audit.service.js';
import {
  LAST_ATTEMPT_START_MS,
  LONG_TRANSACTION,
  runWithTransactionRetry,
} from '../../common/prisma/run-with-transaction-retry.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { EInvoiceIssuanceService } from '../../e-invoice/e-invoice-issuance.service.js';
import { collectCollectiveInvoiceProblems } from '../../invoices/collective/collective-invoice-snapshot.js';
import { isInvoiceSnapshotV3 } from '../../invoices/invoice-snapshot-v3.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { requireActiveCurrentUser } from '../../site/site.authorization.js';
import { requireIdempotencyKey } from '../delivery/sales-delivery-idempotency.js';
import { collectiveCandidate } from './collective-invoice-e-invoice.js';
import {
  collectiveInvoiceConcurrent,
  collectivePreviewStale,
} from './collective-invoice-errors.js';
import {
  claimOf,
  issueCollectiveInvoice,
  type CollectiveIssueRequest,
} from './collective-invoice-issue.js';
import { toCollectiveInput } from './collective-invoice-lines.js';
import {
  ISSUED_INVOICE_SELECT,
  toCollectivePreview,
  toIssuedCollectiveInvoice,
  toPreviewPart,
} from './collective-invoice-response.js';
import {
  loadCollectiveSource,
  requirePart,
} from './collective-invoice-source.js';
import type {
  CollectiveInvoicePreviewDto,
  CollectivePreviewPartDto,
} from './dto/collective-invoice-preview.dto.js';
import type {
  CollectiveInvoicePreviewQueryDto,
  IssueCollectiveInvoiceDto,
} from './dto/issue-collective-invoice.dto.js';
import type { IssuedCollectiveInvoiceDto } from './dto/issued-collective-invoice.dto.js';

/**
 * AUT-4537: the monthly invoice over counter deliveries, for one recipient, site and month. Platform flag and customer
 * setting are not checked: delivered goods must stay billable.
 */
@Injectable()
export class CollectiveInvoiceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly audit: AuditService,
    private readonly eInvoiceIssuance: EInvoiceIssuanceService,
  ) {}

  async preview(
    query: CollectiveInvoicePreviewQueryDto,
  ): Promise<CollectiveInvoicePreviewDto> {
    const { recipientCustomerId, siteId, month } = query;
    const tenantId = await this.tenantContext.getTenantId();
    await this.requireAuthorizedSite(siteId);
    const source = await loadCollectiveSource(this.prisma, {
      tenantId,
      siteId,
      recipientCustomerId,
      month,
    });
    const now = new Date();
    const parts: CollectivePreviewPartDto[] = [];
    for (const part of source.parts) {
      const input = toCollectiveInput(source, part, {
        id: randomUUID(),
        issueDate: now,
      });
      const problems = await collectCollectiveInvoiceProblems(
        this.prisma,
        input,
      );
      parts.push(toPreviewPart(source, part, input, problems));
    }
    return toCollectivePreview(source, parts, now);
  }

  async issue(
    dto: IssueCollectiveInvoiceDto,
    rawKey: string | undefined,
  ): Promise<IssuedCollectiveInvoiceDto> {
    const idempotencyKey = requireIdempotencyKey(rawKey);
    const tenantId = await this.tenantContext.getTenantId();
    // Read before the transaction: inside it these reads would need a second connection.
    await requireActiveCurrentUser(this.prisma, this.tenantContext, tenantId);
    const authUser = this.tenantContext.getAuthenticatedUser();
    const { recipientCustomerId, siteId, month } = dto;
    const request: CollectiveIssueRequest = {
      scope: { tenantId, siteId, recipientCustomerId, month },
      authorizedSiteIds: await this.requireAuthorizedSite(siteId),
      idempotencyKey,
      dto,
      authUser: { userId: authUser?.userId, role: authUser?.role },
    };
    return runWithTransactionRetry(() => this.attempt(request), {
      onExhausted: collectiveInvoiceConcurrent,
      lastAttemptStartMs: LAST_ATTEMPT_START_MS,
    });
  }

  private async requireAuthorizedSite(siteId: string): Promise<string[]> {
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    if (!authorizedSiteIds.includes(siteId)) {
      throw new NotFoundException('Site not found');
    }
    return authorizedSiteIds;
  }

  /** The key is looked up first, because a lost connection can hide a commit, and again after an error. */
  private async attempt(
    request: CollectiveIssueRequest,
  ): Promise<IssuedCollectiveInvoiceDto> {
    const stored = await this.replay(request);
    if (stored) return stored;
    try {
      return await this.issueOnce(request);
    } catch (error) {
      const issued = await this.replay(request);
      if (issued) return issued;
      throw alreadyBilled(error) ? collectivePreviewStale() : error;
    }
  }

  private async issueOnce(
    request: CollectiveIssueRequest,
  ): Promise<IssuedCollectiveInvoiceDto> {
    // Checked without locks first: a stale request must not make others wait.
    const source = await loadCollectiveSource(this.prisma, request.scope);
    const claim = claimOf(
      source.site.legal_entity_id,
      requirePart(source, request.dto.fingerprint),
    );
    const invoice = await this.eInvoiceIssuance.run(
      collectiveCandidate(request, claim.legalEntityId),
      (preflight) =>
        this.prisma.$transaction(
          (tx) =>
            issueCollectiveInvoice(tx, this.audit, request, claim, preflight),
          LONG_TRANSACTION,
        ),
    );
    return toIssuedCollectiveInvoice(invoice);
  }

  /** The invoice this key has already issued, if any. */
  private async replay({
    scope,
    authorizedSiteIds,
    idempotencyKey,
    dto,
  }: CollectiveIssueRequest): Promise<IssuedCollectiveInvoiceDto | null> {
    const invoice = await this.prisma.invoice.findFirst({
      where: { tenant_id: scope.tenantId, idempotency_key: idempotencyKey },
      select: { ...ISSUED_INVOICE_SELECT, site_id: true, snapshot: true },
    });
    if (!invoice) return null;
    const { site_id: siteId, snapshot } = invoice;
    if (!siteId || !authorizedSiteIds.includes(siteId)) {
      throw new NotFoundException('Invoice not found');
    }
    const same =
      isInvoiceSnapshotV3(snapshot) &&
      snapshot.source_fingerprint === dto.fingerprint;
    if (!same) {
      throw new ConflictException({
        code: 'IDEMPOTENCY_KEY_REUSED',
        message: 'Idempotency-Key was already used for another invoice.',
      });
    }
    return toIssuedCollectiveInvoice(invoice);
  }
}

/** The unique rule on delivery lines, the last guard against billing one twice. */
function alreadyBilled(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}
