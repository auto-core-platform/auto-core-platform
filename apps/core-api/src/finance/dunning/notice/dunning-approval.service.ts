import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditLogAction, CustomerType, Prisma } from '@prisma/client';
import { AuditService } from '../../../audit/audit.service.js';
import {
  loadTenantDefaultLocale,
  resolveCustomerDocumentLanguage,
} from '../../../common/i18n/customer-document-language.js';
import { TenantContextService } from '../../../common/services/tenant-context.service.js';
import {
  hashIdempotencyBody,
  parseIdempotencyKey,
} from '../../../customer/customer-create-idempotency.service.js';
import { lockInvoiceRowForUpdate } from '../../../invoices/invoice-snapshot-commit.service.js';
import {
  buildCustomerSnapshot,
  buildSellerSnapshot,
  resolveBrandingSnapshot,
} from '../../../invoices/invoice-snapshot-v2.helpers.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { lockFinanceSettings } from '../../fiscal-lock.helpers.js';
import { loadMemberSiteScope } from '../../receivables/member-site-ids.js';
import { viennaToday } from '../../receivables/receivables-bucket.js';
import {
  evaluateInvoices,
  groupNotices,
  type ProposalContext,
  type ProposalNotice,
} from '../proposal/dunning-proposal.build.js';
import {
  loadCandidateRows,
  loadDunningContext,
  proposalRowSelect,
  type DunningContext,
} from '../proposal/dunning-proposal.load.js';
import { generateDunningNoticeNumber } from './dunning-notice-number.helpers.js';
import type {
  ApproveDunningDto,
  DunningApprovalDto,
} from './dunning-notice.dto.js';
import { toNoticeDto } from './dunning-notice.mapper.js';
import { planNotices, type DroppedPosition } from './dunning-notice.plan.js';
import { noticeRetainUntil } from './dunning-notice.retention.js';
import { buildNoticeSnapshot } from './dunning-notice.snapshot.js';
import { assertDunningBankDetails } from './pdf/dunning-bank-details.js';

/** Audit source and permission operation of an approval. */
export const DUNNING_APPROVE_OPERATION = 'finance.dunning.approve';

type ApprovalRun = {
  tx: Prisma.TransactionClient;
  tenantId: string;
  legalEntityId: string;
  siteIds: readonly string[];
};

@Injectable()
export class DunningApprovalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Creates the notices of the approved positions in one transaction. Balance, blocks and levels are read again
   * inside it; what changed meanwhile is dropped with a reason. The same idempotency key returns the first result.
   */
  async approve(
    dto: ApproveDunningDto,
    rawKey: string | undefined,
    now: Date = new Date(),
  ): Promise<DunningApprovalDto> {
    if (rawKey === undefined) {
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'Idempotency-Key header is required.',
      });
    }
    const key = parseIdempotencyKey(rawKey);
    const requestHash = hashIdempotencyBody(dto);
    const tenantId = await this.tenantContext.getTenantId();
    const scope = await loadMemberSiteScope(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    if (!scope.legalEntityIds.includes(dto.legalEntityId)) {
      throw new NotFoundException();
    }

    return this.prisma.$transaction(
      async (tx) => {
        // Approvals of one tenant run one after the other: each sees the notices and fees of the earlier ones.
        await lockFinanceSettings(tx, tenantId);
        const replay = await this.replay(tx, tenantId, key, requestHash);
        if (replay) return replay;
        const run = {
          tx,
          tenantId,
          legalEntityId: dto.legalEntityId,
          siteIds: scope.siteIds,
        };
        return this.create(run, dto, { key, requestHash }, viennaToday(now));
      },
      { maxWait: 10_000, timeout: 30_000 },
    );
  }

  private async replay(
    tx: Prisma.TransactionClient,
    tenantId: string,
    key: string,
    requestHash: string,
  ): Promise<DunningApprovalDto | null> {
    const approval = await tx.dunningApproval.findFirst({
      where: { tenant_id: tenantId, idempotency_key: key },
      include: { notices: { orderBy: { notice_number: 'asc' } } },
    });
    if (!approval) return null;
    if (approval.request_hash !== requestHash) {
      throw new ConflictException({
        code: 'IDEMPOTENCY_KEY_REUSED',
        message: 'Idempotency-Key was already used with another request body.',
      });
    }
    return {
      approvalId: approval.id,
      notices: approval.notices.map(toNoticeDto),
      dropped: approval.dropped as unknown as DroppedPosition[],
    };
  }

  private async create(
    run: ApprovalRun,
    dto: ApproveDunningDto,
    idempotency: { key: string; requestHash: string },
    today: string,
  ): Promise<DunningApprovalDto> {
    const { tx, tenantId } = run;
    const legalEntity = await tx.legalEntity.findFirst({
      where: { tenant_id: tenantId, id: run.legalEntityId },
    });
    if (!legalEntity) throw new NotFoundException();
    // The letter must say where to pay (AUT-1084).
    assertDunningBankDetails(legalEntity);

    const context = {
      ...(await loadDunningContext(tx, tenantId, today)),
      countryIso: legalEntity.country_iso,
    };
    const { entries, dropped } = await this.recheck(run, dto, context);
    const approval = await tx.dunningApproval.create({
      data: {
        tenant_id: tenantId,
        idempotency_key: idempotency.key,
        request_hash: idempotency.requestHash,
        dropped,
      },
    });

    const notices = groupNotices(entries, context.levels);
    const customers = await tx.customer.findMany({
      where: {
        tenant_id: tenantId,
        id: { in: notices.map((notice) => notice.customerId) },
      },
      orderBy: { id: 'asc' },
    });
    const byId = new Map(customers.map((customer) => [customer.id, customer]));
    const [defaultLocale, branding] = await Promise.all([
      loadTenantDefaultLocale(tx, tenantId),
      resolveBrandingSnapshot(tx, tenantId, run.legalEntityId, new Date()),
    ]);
    const seller = buildSellerSnapshot(legalEntity);

    const created: DunningApprovalDto['notices'] = [];
    // Numbers follow the customer id order; one after the other, so the series has no gaps.
    for (const notice of [...notices].sort((a, b) =>
      a.customerId.localeCompare(b.customerId),
    )) {
      const customer = byId.get(notice.customerId);
      const level = context.levels.find((l) => l.level === notice.level);
      if (!customer || !level) throw new NotFoundException();
      const snapshot = buildNoticeSnapshot({
        noticeNumber: await generateDunningNoticeNumber(tx, tenantId, today),
        noticeDay: today,
        notice,
        level,
        language: resolveCustomerDocumentLanguage(customer, defaultLocale),
        customer: buildCustomerSnapshot(customer),
        seller,
        branding,
      });
      const row = await this.store(run, {
        approvalId: approval.id,
        notice,
        snapshot,
        retainUntil: noticeRetainUntil(today, legalEntity.country_iso),
      });
      created.push(toNoticeDto(row));
    }
    return { approvalId: approval.id, notices: created, dropped };
  }

  /** Locks the approved invoices (a payment cannot slip in), then reads balance, blocks and levels again. */
  private async recheck(
    run: ApprovalRun,
    dto: ApproveDunningDto,
    context: DunningContext & Pick<ProposalContext, 'countryIso'>,
  ) {
    const { tx, tenantId, legalEntityId, siteIds } = run;
    const invoiceIds = dto.positions.map((position) => position.invoiceId);
    const found = await tx.invoice.findMany({
      where: {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
        site_id: { in: [...siteIds] },
        id: { in: invoiceIds },
      },
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    // Fixed order; balance and blocks are read after the locks.
    for (const { id } of found) {
      await lockInvoiceRowForUpdate(tx, tenantId, id);
    }
    const scope = {
      tenantId,
      legalEntityId,
      today: context.today,
      invoiceIds,
      siteIds,
    };
    const candidates = await loadCandidateRows(tx, scope);
    const requested = await tx.invoice.findMany({
      where: {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
        site_id: { in: [...siteIds] },
        id: { in: invoiceIds },
      },
      select: { status: true, ...proposalRowSelect(tenantId) },
    });
    const existing = await tx.dunningNoticePosition.findMany({
      where: {
        tenant_id: tenantId,
        invoice_id: { in: invoiceIds },
        notice: { cancelled_at: null },
      },
      select: { invoice_id: true, level: true, holds_b2b_flat_fee: true },
    });
    return planNotices({
      requested: dto.positions,
      eligible: evaluateInvoices(candidates, context).positions,
      rows: new Map(requested.map((row) => [row.id, row])),
      existing,
      today: context.today,
    });
  }

  private async store(
    { tx, tenantId, legalEntityId }: ApprovalRun,
    input: {
      approvalId: string;
      notice: ProposalNotice;
      snapshot: ReturnType<typeof buildNoticeSnapshot>;
      retainUntil: string;
    },
  ) {
    const { notice, snapshot } = input;
    const row = await tx.dunningNotice.create({
      data: {
        tenant_id: tenantId,
        approval_id: input.approvalId,
        legal_entity_id: legalEntityId,
        customer_id: notice.customerId,
        notice_number: snapshot.notice_number,
        level: snapshot.level,
        notice_date: new Date(snapshot.notice_date),
        snapshot,
        retain_until: new Date(input.retainUntil),
        approved_by_user_id: this.tenantContext.getAuthenticatedUser()?.userId,
      },
    });
    await tx.dunningNoticePosition.createMany({
      data: notice.positions.map((position) => ({
        tenant_id: tenantId,
        notice_id: row.id,
        invoice_id: position.invoiceId,
        level: position.level,
        holds_b2b_flat_fee:
          notice.customerType === CustomerType.COMPANY && position.fee.gt(0),
      })),
    });
    await this.audit.recordTenantMutation(
      {
        entityType: 'DunningNotice',
        entityId: row.id,
        action: AuditLogAction.CREATE,
        source: DUNNING_APPROVE_OPERATION,
        after: {
          noticeNumber: snapshot.notice_number,
          customerId: notice.customerId,
          level: snapshot.level,
          outstandingTotal: snapshot.outstanding_total,
          fee: snapshot.fee,
        },
      },
      tx,
    );
    return row;
  }
}
