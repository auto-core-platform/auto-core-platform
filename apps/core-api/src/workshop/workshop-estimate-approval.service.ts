import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  EstimateApprovalChannel,
  EstimateApprovalDecision,
  Prisma,
  WorkshopEstimateStatus,
} from '@prisma/client';
import { EstimateRealtimeService } from '../dashboard-realtime/estimate-realtime.service.js';
import type { SignatureRequest } from '@prisma/client';
import type {
  SignatureApplyResult,
  SignatureEvidence,
} from '../signature/signature-subject-handler.js';
import { AuditService } from '../audit/audit.service.js';
import { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import { DomainEventConsumerCloudTasksService } from '../domain-event-consumer/domain-event-consumer-cloud-tasks.service.js';
import { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import { RequestContextService } from '../common/services/request-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import type {
  RecordWorkshopEstimateDecisionDto,
  WorkshopEstimateSelectionQuoteDto,
} from './dto/record-workshop-estimate-decision.dto.js';
import type { WorkshopEstimateVersionDetailDto } from './dto/workshop-estimate-response.dto.js';
import {
  assertAmountQuoted,
  assertReactionFits,
  assertSentSnapshot,
  assertVersionDecidable,
  buildAdvisorApprovalData,
  signatureDecisionBlock,
  decisionToVersionStatus,
  appendEstimateDecisionDomainEvent,
  resolveAdvisorDecidedAt,
  resolveAdvisorProof,
} from './workshop-estimate-decision.helpers.js';
import {
  assertOrderOpenForDecision,
  lockOrderAndCheckClosed,
} from './workshop-estimate-order-closed.js';
import { runEstimateDecidedConsumerAfterCommit } from './wake-estimate-decided-consumer.js';
import {
  WorkshopEstimateConfirmationService,
  type QueuedConfirmation,
} from './workshop-estimate-confirmation.service.js';
import { WorkshopEstimateDecidedConsumerService } from './workshop-estimate-decided-consumer.service.js';
import {
  resolveActorUserId,
  resolveEstimateScope,
  type EstimateScope,
} from './workshop-estimate-scope.js';
import { WorkshopEstimateService } from './workshop-estimate.service.js';
import {
  freezeAndApproveByPhoneInTx,
  type PhoneApprovalInput,
} from './workshop-estimate-phone-approval.js';
import { WorkshopEstimateSignatureService } from './workshop-estimate-signature.service.js';
import {
  partialApprovalOf,
  WorkshopEstimatePartialApprovalService,
} from './workshop-estimate-partial-approval.service.js';
import { selectEstimate } from './workshop-estimate-selection.js';
import type { WorkshopEstimateSnapshot } from './workshop-estimate-snapshot.js';

const DECISION_VERSION_SELECT = {
  id: true,
  status: true,
  sent_at: true,
  valid_until: true,
  total_gross: true,
  snapshot: true,
  snapshot_sha256: true,
  pdf_sha256: true,
  legal_text_version: true,
  legal_text_sha256: true,
  estimate: { select: { workshop_order_id: true } },
} satisfies Prisma.WorkshopEstimateVersionSelect;

type DecisionVersion = Prisma.WorkshopEstimateVersionGetPayload<{
  select: typeof DECISION_VERSION_SELECT;
}>;

/**
 * Advisor-recorded decision on a sent estimate version (AUT-355, ADR-0025 §5 and §7). One transaction moves the
 * version out of SENT with a guarded update, writes the evidence row, writes the audit row and enqueues the domain
 * event. An approval by phone also queues the customer's confirmation mail (AUT-3882).
 */
@Injectable()
export class WorkshopEstimateApprovalService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(DomainEventStoreService)
    private readonly domainEventStore: DomainEventStoreService,
    @Inject(WorkshopEstimateDecidedConsumerService)
    private readonly estimateDecidedConsumer: WorkshopEstimateDecidedConsumerService,
    @Inject(DomainEventConsumerCloudTasksService)
    private readonly estimateDecidedConsumerWakeUps: DomainEventConsumerCloudTasksService,
    @Inject(RequestContextService)
    private readonly requestContext: RequestContextService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(WorkshopEstimateService)
    private readonly estimates: WorkshopEstimateService,
    @Inject(EstimateRealtimeService)
    private readonly estimateRealtime: EstimateRealtimeService,
    @Inject(WorkshopEstimatePartialApprovalService)
    private readonly partialApprovals: WorkshopEstimatePartialApprovalService,
    @Inject(WorkshopEstimateConfirmationService)
    private readonly confirmations: WorkshopEstimateConfirmationService,
    @Inject(NotificationOutboxService)
    private readonly outbox: NotificationOutboxService,
    @Optional()
    @Inject(WorkshopEstimateSignatureService)
    private readonly signatures?: WorkshopEstimateSignatureService,
  ) {}

  async recordAdvisorDecision(
    versionId: string,
    dto: RecordWorkshopEstimateDecisionDto,
  ): Promise<WorkshopEstimateVersionDetailDto> {
    const scope = await this.resolveScope();
    const actorUserId = await resolveActorUserId({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      tenantId: scope.tenantId,
    });
    await this.expireIfPastValidity(scope, versionId, new Date());

    const confirmation = await this.prisma
      .$transaction((tx) =>
        this.writeDecision(tx, scope, versionId, dto, actorUserId),
      )
      .catch(mapDecisionWriteError);
    await this.confirmations.wakeUp(confirmation?.id ?? null, scope.tenantId);

    await this.estimateRealtime.emitVersion(scope.tenantId, versionId);

    await runEstimateDecidedConsumerAfterCommit(
      this.estimateDecidedConsumer,
      this.estimateDecidedConsumerWakeUps,
      scope.tenantId,
    );

    return this.estimates.getVersion(versionId);
  }

  /** The amounts of a selection on a sent version, for the advisor on the phone. Changes nothing. */
  async quoteSelection(
    versionId: string,
    declinedTaskKeys: string[],
  ): Promise<WorkshopEstimateSelectionQuoteDto> {
    const scope = await this.resolveScope();
    const version = await this.loadVersion(this.prisma, scope, versionId);
    const snapshot = snapshotOf(version);
    if (!snapshot) {
      throw new NotFoundException('Workshop estimate version not found');
    }
    const { declinedTaskIds } = partialApprovalOf(snapshot, declinedTaskKeys);
    const { totals } = selectEstimate(snapshot, declinedTaskIds);
    return {
      total_net: totals.total_net,
      total_tax: totals.total_tax,
      total_gross: totals.total_gross,
    };
  }

  /**
   * AUT-4737: freezes the current version of the order and approves it as agreed on the phone, inside the caller's
   * transaction. Call {@link afterPhoneApproval} once it committed.
   */
  async approveByPhoneInTx(
    tx: Prisma.TransactionClient,
    input: PhoneApprovalInput,
  ): Promise<{
    versionId: string;
    totalGross: string;
    confirmationId: string | null;
  }> {
    const scope = await this.resolveScope();
    const actorUserId = await resolveActorUserId({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      tenantId: scope.tenantId,
    });
    return freezeAndApproveByPhoneInTx(
      tx,
      {
        outbox: this.outbox,
        signatures: this.signatures,
        audit: this.audit,
        domainEventStore: this.domainEventStore,
        confirmations: this.confirmations,
        partialApprovals: this.partialApprovals,
        traceId: this.requestContext.getTraceId(),
      },
      scope,
      actorUserId,
      input,
    );
  }

  /** The mail, the realtime signal and the decided consumer of a committed phone approval. */
  async afterPhoneApproval(
    tenantId: string,
    versionId: string,
    confirmationId: string | null,
  ): Promise<void> {
    await this.confirmations.wakeUp(confirmationId, tenantId);
    await this.estimateRealtime.emitVersion(tenantId, versionId);
    await runEstimateDecidedConsumerAfterCommit(
      this.estimateDecidedConsumer,
      this.estimateDecidedConsumerWakeUps,
      tenantId,
    );
  }

  private async writeDecision(
    tx: Prisma.TransactionClient,
    scope: EstimateScope,
    versionId: string,
    dto: RecordWorkshopEstimateDecisionDto,
    actorUserId: string,
  ): Promise<QueuedConfirmation | null> {
    const now = new Date();
    const version = await this.loadVersion(tx, scope, versionId);
    await assertOrderOpenForDecision(
      tx,
      scope.tenantId,
      version.estimate.workshop_order_id,
    );
    assertVersionDecidable(version, now);
    const selection = partialApprovalOf(
      snapshotOf(version),
      dto.decision === EstimateApprovalDecision.APPROVED
        ? dto.declined_task_keys
        : undefined,
    );
    assertAmountQuoted(
      dto.amount_quoted_gross,
      selection.declinedTaskIds.length
        ? new Prisma.Decimal(selection.approvedGross)
        : version.total_gross,
    );
    assertReactionFits(dto.decision, dto.customer_reaction);
    const decidedAt = resolveAdvisorDecidedAt(
      dto.decided_at,
      version.sent_at,
      now,
    );
    const proof = resolveAdvisorProof({
      channel: dto.channel,
      note: dto.note,
      customerName: dto.customer_name,
      customerConfirmed: dto.customer_confirmed,
    });
    const decision = dto.decision;
    const channel = dto.channel;
    await this.moveVersion(tx, scope, versionId, decision);
    await this.partialApprovals.applyInTx(tx, {
      tenantId: scope.tenantId,
      siteId: scope.siteId,
      orderId: version.estimate.workshop_order_id,
      versionId,
      decidedAt,
      selection,
      approved: decision === EstimateApprovalDecision.APPROVED,
      actorUserId,
    });
    await this.signatures?.cancelDecidedInTx(tx, {
      tenantId: scope.tenantId,
      versionId,
      actorUserId,
    });

    const approval = await tx.workshopEstimateApproval.create({
      data: buildAdvisorApprovalData({
        tenantId: scope.tenantId,
        versionId,
        version,
        decision,
        channel,
        decidedAt,
        amountGross: dto.amount_quoted_gross,
        reaction: dto.customer_reaction,
        note: proof.note,
        customerName: proof.customerName,
        recordedByUserId: actorUserId,
      }),
      select: { id: true },
    });
    await this.audit.recordTenantMutation(
      {
        entityType: 'WorkshopEstimateApproval',
        entityId: approval.id,
        action: AuditLogAction.CREATE,
        actorUserId,
        source: 'workshop-estimate-approval',
        after: {
          workshop_estimate_version_id: versionId,
          decision,
          channel,
          decided_at: decidedAt.toISOString(),
          amount_quoted_gross: dto.amount_quoted_gross,
          customer_reaction: dto.customer_reaction ?? null,
          content_sha256: version.snapshot_sha256,
          note: proof.note,
          customer_name: proof.customerName,
          recorded_by_user_id: actorUserId,
        },
      },
      tx,
    );
    await appendEstimateDecisionDomainEvent(tx, {
      tenantId: scope.tenantId,
      siteId: scope.siteId,
      approvalId: approval.id,
      versionId,
      workshopOrderId: version.estimate.workshop_order_id,
      decision,
      decidedAt,
      traceId: this.requestContext.getTraceId() ?? approval.id,
      domainEventStore: this.domainEventStore,
    });
    if (decision !== EstimateApprovalDecision.APPROVED) return null;
    return this.confirmations.queueInTx(tx, {
      tenantId: scope.tenantId,
      versionId,
      approvalId: approval.id,
      channel,
      approvedAt: decidedAt,
    });
  }

  /**
   * A completed autosign signature as the approval of the version (ADR-0049 §5.3), inside the worker's transaction.
   * Tenant and site come from the request, there is no staff actor, and the lazy expiry is not run: a signature made
   * before `valid_until` approves a `SENT` version and, only here, an `EXPIRED` one. A signature that cannot be
   * applied is not an error: `LATE` stores it without effect, `CANCEL` says another channel decided first.
   */
  async recordSignatureDecisionInTx(
    tx: Prisma.TransactionClient,
    request: SignatureRequest,
    evidence: SignatureEvidence,
  ): Promise<SignatureApplyResult> {
    const scope = { tenantId: request.tenant_id, siteId: request.site_id };
    const version = await this.loadVersion(
      tx,
      scope,
      request.workshop_estimate_version_id ?? '',
    );
    const block = signatureDecisionBlock(version, evidence.signedAt);
    if (block === 'DECIDED') {
      return { outcome: 'CANCEL', reason: 'ESTIMATE_DECIDED' };
    }
    if (block === 'LATE') return { outcome: 'LATE' };
    const closed = await lockOrderAndCheckClosed(
      tx,
      scope.tenantId,
      version.estimate.workshop_order_id,
    );
    if (closed) return { outcome: 'CANCEL', reason: 'ESTIMATE_EXPIRED' };
    assertSentSnapshot(version);
    const moved = await tx.workshopEstimateVersion.updateMany({
      where: {
        id: version.id,
        tenant_id: scope.tenantId,
        status: {
          in: [WorkshopEstimateStatus.SENT, WorkshopEstimateStatus.EXPIRED],
        },
      },
      data: { status: WorkshopEstimateStatus.APPROVED },
    });
    if (moved.count !== 1) {
      // Another channel moved the version between the read and the guarded update.
      return { outcome: 'CANCEL', reason: 'ESTIMATE_DECIDED' };
    }
    const approval = await tx.workshopEstimateApproval.create({
      data: {
        tenant_id: scope.tenantId,
        workshop_estimate_version_id: version.id,
        channel: EstimateApprovalChannel.AUTOSIGN,
        decision: EstimateApprovalDecision.APPROVED,
        decided_at: evidence.signedAt,
        content_sha256: version.snapshot_sha256,
        pdf_sha256: version.pdf_sha256,
        legal_text_version: version.legal_text_version,
        legal_text_sha256: version.legal_text_sha256,
        legal_blocks_accepted: false,
        b2c_declaration_accepted: false,
        recipient_email: evidence.signeeEmail,
        typed_full_name: evidence.signeeName,
        amount_quoted_gross: version.total_gross,
        signature_request_id: request.id,
      },
      select: { id: true },
    });
    await this.audit.recordTenantMutation(
      {
        entityType: 'WorkshopEstimateApproval',
        entityId: approval.id,
        action: AuditLogAction.CREATE,
        actorType: AuditActorType.SYSTEM,
        source: 'workshop-estimate-signature',
        after: {
          workshop_estimate_version_id: version.id,
          decision: EstimateApprovalDecision.APPROVED,
          channel: EstimateApprovalChannel.AUTOSIGN,
          decided_at: evidence.signedAt.toISOString(),
          content_sha256: version.snapshot_sha256,
          signature_request_id: request.id,
        },
      },
      tx,
    );
    // AUT-3886: a signature covers the whole estimate, so work declined before is open work again.
    await this.partialApprovals.applyInTx(tx, {
      tenantId: scope.tenantId,
      siteId: scope.siteId,
      orderId: version.estimate.workshop_order_id,
      versionId: version.id,
      decidedAt: evidence.signedAt,
      selection: partialApprovalOf(
        version.snapshot as unknown as WorkshopEstimateSnapshot,
        undefined,
      ),
      approved: true,
      actorUserId: null,
    });
    await appendEstimateDecisionDomainEvent(tx, {
      tenantId: scope.tenantId,
      siteId: scope.siteId,
      approvalId: approval.id,
      versionId: version.id,
      workshopOrderId: version.estimate.workshop_order_id,
      decision: EstimateApprovalDecision.APPROVED,
      decidedAt: evidence.signedAt,
      traceId: this.requestContext.getTraceId() ?? approval.id,
      domainEventStore: this.domainEventStore,
    });
    await this.signatures?.cancelDecidedInTx(tx, {
      tenantId: scope.tenantId,
      versionId: version.id,
      actorUserId: null,
      exceptRequestId: request.id,
    });
    return { outcome: 'APPLIED' };
  }

  private async loadVersion(
    tx: Pick<Prisma.TransactionClient, 'workshopEstimateVersion'>,
    scope: EstimateScope,
    versionId: string,
  ): Promise<DecisionVersion> {
    const version = await tx.workshopEstimateVersion.findFirst({
      where: {
        id: versionId,
        tenant_id: scope.tenantId,
        estimate: { site_id: scope.siteId },
      },
      select: DECISION_VERSION_SELECT,
    });
    if (!version) {
      throw new NotFoundException('Workshop estimate version not found');
    }
    return version;
  }

  /** Guarded by SENT: a concurrent decision or supersession makes this update match nothing. */
  private async moveVersion(
    tx: Prisma.TransactionClient,
    scope: EstimateScope,
    versionId: string,
    decision: EstimateApprovalDecision,
  ): Promise<void> {
    const moved = await tx.workshopEstimateVersion.updateMany({
      where: {
        id: versionId,
        tenant_id: scope.tenantId,
        status: WorkshopEstimateStatus.SENT,
      },
      data: { status: decisionToVersionStatus(decision) },
    });
    if (moved.count !== 1) {
      throw new ConflictException({
        code: 'ESTIMATE_DECISION_CONFLICT',
        message:
          'The estimate changed while the decision was recorded. Reload it and try again.',
      });
    }
  }

  /** A SENT version past its validity becomes EXPIRED before the decision is refused (ADR-0025 §4). */
  private async expireIfPastValidity(
    scope: EstimateScope,
    versionId: string,
    now: Date,
  ): Promise<void> {
    await this.prisma.workshopEstimateVersion.updateMany({
      where: {
        id: versionId,
        tenant_id: scope.tenantId,
        status: WorkshopEstimateStatus.SENT,
        valid_until: { lt: now },
        estimate: { site_id: scope.siteId },
      },
      data: { status: WorkshopEstimateStatus.EXPIRED },
    });
  }

  private resolveScope(): Promise<EstimateScope> {
    return resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
  }
}

function snapshotOf(version: {
  snapshot: Prisma.JsonValue;
}): WorkshopEstimateSnapshot | null {
  return version.snapshot as WorkshopEstimateSnapshot | null;
}

/** A racing decision that wins the evidence unique key is a conflict for the second advisor, not a server error. */
function mapDecisionWriteError(error: unknown): never {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  ) {
    throw new ConflictException({
      code: 'ESTIMATE_DECISION_CONFLICT',
      message: 'This estimate version already has a decision.',
    });
  }
  throw error;
}
