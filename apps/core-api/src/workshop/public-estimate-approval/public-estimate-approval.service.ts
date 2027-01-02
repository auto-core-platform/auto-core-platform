import { EstimateRealtimeService } from '../../dashboard-realtime/estimate-realtime.service.js';
import {
  ConflictException,
  GoneException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  EstimateApprovalChannel,
  EstimateApprovalDecision,
  type EstimateDeclineReason,
  Prisma,
  TyreWheelPosition,
  WorkshopEstimateStatus,
  type WorkshopOrderStatus,
} from '@prisma/client';
import type { DisplayLanguage } from '../../common/i18n/display-language.js';
import { AuditService } from '../../audit/audit.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { DomainEventStoreService } from '../../domain-event-store/domain-event-store.service.js';
import { DomainEventConsumerCloudTasksService } from '../../domain-event-consumer/domain-event-consumer-cloud-tasks.service.js';
import { RequestContextService } from '../../common/services/request-context.service.js';
import { MechanicMediaStorage } from '../../mechanic/mechanic-media.storage.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { appendEstimateDecisionDomainEvent } from '../workshop-estimate-decision.helpers.js';
import { runEstimateDecidedConsumerAfterCommit } from '../wake-estimate-decided-consumer.js';
import {
  WorkshopEstimatePdfService,
  type WorkshopEstimatePdfStream,
} from '../workshop-estimate-pdf.service.js';
import {
  WorkshopEstimateConfirmationService,
  type QueuedConfirmation,
} from '../workshop-estimate-confirmation.service.js';
import { WorkshopEstimateDecidedConsumerService } from '../workshop-estimate-decided-consumer.service.js';
import {
  isOrderClosedForDecision,
  lockOrderAndCheckClosed,
} from '../workshop-estimate-order-closed.js';
import {
  DISTANCE_ORDER_SELECT,
  type DistanceOrder,
  type OnlineOrderMode,
} from '../distance-contract/distance-contract.mode.js';
import {
  DistanceContractService,
  type DistanceContractTerms,
} from '../distance-contract/distance-contract.service.js';
import type { WithdrawalTexts } from '../distance-contract/withdrawal-text.source.js';
import { hashApprovalToken } from '../workshop-estimate-approval-token.helpers.js';
import type { WorkshopEstimateSnapshot } from '../workshop-estimate-snapshot.js';
import {
  ESTIMATE_APPROVAL_ERRORS,
  ESTIMATE_APPROVAL_TOKEN_DECISION_LIMIT,
  ESTIMATE_APPROVAL_TOKEN_PATTERN,
  ESTIMATE_APPROVAL_TOKEN_QUESTION_LIMIT,
  ESTIMATE_APPROVAL_TOKEN_READ_LIMIT,
  ESTIMATE_APPROVAL_TOKEN_WINDOW_MS,
} from './public-estimate-approval.constants.js';
import {
  PublicEstimateDecision,
  type PublicEstimateDecisionDto,
} from './public-estimate-approval.dto.js';
import { createEstimateQuestionTask } from './public-estimate-question.js';
import {
  PublicEstimateApprovalLookup,
  type PublicEstimateApprovalTokenRow,
} from './public-estimate-approval.lookup.js';
import { PublicEstimateApprovalRateLimiter } from './public-estimate-approval.rate-limit.js';
import {
  projectPublicEstimate,
  projectPublicSelection,
  type PublicEstimateView,
} from './public-estimate-approval.projection.js';
import {
  partialApprovalOf,
  type PartialApproval,
  WorkshopEstimatePartialApprovalService,
} from '../workshop-estimate-partial-approval.service.js';
import { estimateTaskChoices } from '../workshop-estimate-selection.js';
import { WorkshopEstimateSignatureService } from '../workshop-estimate-signature.service.js';

/** Request facts kept as evidence on a decision. Truncated to the column sizes the evidence row allows. */
export type PublicApprovalRequestMeta = {
  ip: string | null;
  userAgent: string | null;
  acceptLanguage: string | null;
};

export type PublicEstimateDecisionResult = {
  decision: 'APPROVED' | 'DECLINED';
  decided_at: string;
  /** Where the confirmation mail goes, or null when none was written. */
  confirmation_email: string | null;
};

type ResolvedApproval = {
  tokenId: string;
  tenantId: string;
  versionId: string;
  /** The customer already answered: the link only reads, and a decision is refused. */
  decided: boolean;
  /** Read live on every request, so a car that arrives after the send unlocks the same link (AUT-3885). */
  order: DistanceOrder;
  /** The phone of the company that runs the site, for "Werkstatt anrufen" (AUT-3887). */
  workshopPhone: string | null;
};

/** What a link shows for calling the workshop, also when the link can no longer be used. */
export type PublicEstimateWorkshopContact = { phone: string | null };

/** The recorded answer, shown on a link that was already used. */
export type PublicEstimateRecordedDecision = {
  decision: 'APPROVED' | 'DECLINED';
  decided_at: string;
};

/** The texts of a distance contract; `text_sha256` is sent back with the order. */
export type PublicDistanceContractTerms = {
  text_sha256: string;
  de: WithdrawalTexts;
  en: WithdrawalTexts | null;
};

export type PublicEstimateReadResult = PublicEstimateView & {
  /** False for a private customer who was never in the shop: the page then asks to call or come by (AUT-3885). */
  online_order_available: boolean;
  /** AUT-4239: the withdrawal information to show before a remote order; null for every other order. */
  distance_contract: PublicDistanceContractTerms | null;
  /** Null while the estimate can still be decided. */
  decision: PublicEstimateRecordedDecision | null;
  /** AUT-4239: this decided link concluded a distance contract, so there may be something to withdraw from. */
  has_distance_contract: boolean;
  /** AUT-3886: keys of the tasks declined in a partial approval. */
  declined_task_keys: string[];
  workshop_phone: string | null;
};

const MAX_IP_LENGTH = 64;
const MAX_USER_AGENT_LENGTH = 512;
const MAX_ACCEPT_LANGUAGE_LENGTH = 200;
const PUBLIC_TYRE_PHOTO_SIGNED_URL_TTL_SECONDS = 300;
const TYRE_WHEEL_POSITIONS = new Set<string>(Object.values(TyreWheelPosition));

/**
 * The public approval route (ADR-0025 §7, AUT-373). A read is repeatable and changes nothing except the
 * on-access expiry. A decision consumes the token, moves the version and writes the evidence row in one
 * transaction, guarded by updateMany on the token and the version status.
 */
@Injectable()
export class PublicEstimateApprovalService {
  constructor(
    private readonly lookup: PublicEstimateApprovalLookup,
    private readonly tenantContext: TenantContextService,
    private readonly prisma: PrismaService,
    private readonly limiter: PublicEstimateApprovalRateLimiter,
    private readonly audit: AuditService,
    private readonly domainEventStore: DomainEventStoreService,
    private readonly requestContext: RequestContextService,
    private readonly estimateDecidedConsumer: WorkshopEstimateDecidedConsumerService,
    private readonly estimateDecidedConsumerWakeUps: DomainEventConsumerCloudTasksService,
    private readonly mediaStorage: MechanicMediaStorage,
    private readonly estimateRealtime: EstimateRealtimeService,
    private readonly partialApprovals: WorkshopEstimatePartialApprovalService,
    private readonly confirmations: WorkshopEstimateConfirmationService,
    private readonly pdfs: WorkshopEstimatePdfService,
    private readonly distance: DistanceContractService,
    @Optional()
    @Inject(WorkshopEstimateSignatureService)
    private readonly signatures?: WorkshopEstimateSignatureService,
  ) {}

  async read(
    rawToken: string,
    now = new Date(),
  ): Promise<PublicEstimateReadResult> {
    this.assertWellFormed(rawToken);
    this.consumeTokenRate(
      rawToken,
      'read',
      ESTIMATE_APPROVAL_TOKEN_READ_LIMIT,
      now,
    );
    const approval = await this.resolve(rawToken, now, true);
    const snapshot = await this.loadReadableSnapshot(approval);
    const declined = await this.loadDeclinedTasks(approval, snapshot);
    const online = this.distance.mode(snapshot, approval.order);
    const decision = approval.decided
      ? await this.loadDecision(approval)
      : null;
    return {
      ...projectPublicEstimate(snapshot),
      ...projectPublicSelection(
        snapshot,
        declined.map((task) => task.task_id),
      ),
      online_order_available: online.mode !== 'BLOCKED',
      distance_contract: termsToShow(online, approval.decided),
      decision,
      has_distance_contract:
        decision?.decision === 'APPROVED' &&
        (await this.hasDistanceContract(approval)),
      declined_task_keys: declined.map((task) => task.key),
      workshop_phone: approval.workshopPhone,
    };
  }

  /**
   * The workshop's phone for any link that was ever issued, so that an expired or used link can still offer a call.
   * It tells nothing about the estimate.
   */
  async contact(
    rawToken: string,
    now = new Date(),
  ): Promise<PublicEstimateWorkshopContact> {
    this.assertWellFormed(rawToken);
    this.consumeTokenRate(
      rawToken,
      'read',
      ESTIMATE_APPROVAL_TOKEN_READ_LIMIT,
      now,
    );
    const row = await this.findLink(rawToken);
    const version = await this.prisma.workshopEstimateVersion.findFirst({
      where: {
        tenant_id: row.tenant_id,
        id: row.workshop_estimate_version_id,
      },
      select: {
        estimate: {
          select: {
            site: { select: { legal_entity: { select: { phone: true } } } },
          },
        },
      },
    });
    if (!version) {
      throw this.notFound();
    }
    return { phone: phoneOrNull(version.estimate.site.legal_entity.phone) };
  }

  /** A question keeps the estimate open: it files a task for the advisor and changes nothing else. */
  async ask(
    rawToken: string,
    question: string,
    now = new Date(),
  ): Promise<void> {
    this.assertWellFormed(rawToken);
    this.consumeTokenRate(
      rawToken,
      'question',
      ESTIMATE_APPROVAL_TOKEN_QUESTION_LIMIT,
      now,
    );
    const text = question.trim();
    if (!text) {
      throw new UnprocessableEntityException(
        ESTIMATE_APPROVAL_ERRORS.questionEmpty,
      );
    }
    const approval = await this.resolve(rawToken, now);
    await this.prisma.$transaction((tx) =>
      createEstimateQuestionTask(tx, this.audit, {
        tenantId: approval.tenantId,
        versionId: approval.versionId,
        question: text,
        now,
      }),
    );
    await this.estimateRealtime.emitVersion(
      approval.tenantId,
      approval.versionId,
    );
  }

  /** The amounts of a selection, computed as the decision and the invoice compute them. Changes nothing. */
  async quote(
    rawToken: string,
    declinedTaskKeys: string[],
    now = new Date(),
  ): Promise<Pick<PublicEstimateView, 'lines' | 'totals'>> {
    this.assertWellFormed(rawToken);
    this.consumeTokenRate(
      rawToken,
      'quote',
      ESTIMATE_APPROVAL_TOKEN_READ_LIMIT,
      now,
    );
    const approval = await this.resolve(rawToken, now);
    const snapshot = await this.loadReadableSnapshot(approval);
    const selection = partialApprovalOf(snapshot, declinedTaskKeys);
    return projectPublicSelection(snapshot, selection.declinedTaskIds);
  }

  /** The tasks the customer declined in an already recorded answer, so the page shows what was approved. */
  private async loadDeclinedTasks(
    approval: ResolvedApproval,
    snapshot: WorkshopEstimateSnapshot,
  ) {
    if (!approval.decided) return [];
    const version = await this.prisma.workshopEstimateVersion.findFirst({
      where: { tenant_id: approval.tenantId, id: approval.versionId },
      select: { declined_task_ids: true },
    });
    const declined = new Set(version?.declined_task_ids);
    return estimateTaskChoices(snapshot).filter((task) =>
      declined.has(task.task_id),
    );
  }

  async readTyrePhotoUrl(
    rawToken: string,
    position: string,
    now = new Date(),
  ): Promise<string> {
    this.assertWellFormed(rawToken);
    if (!TYRE_WHEEL_POSITIONS.has(position)) {
      throw new NotFoundException(ESTIMATE_APPROVAL_ERRORS.notFound);
    }
    this.consumeTokenRate(
      rawToken,
      'read',
      ESTIMATE_APPROVAL_TOKEN_READ_LIMIT,
      now,
    );
    const approval = await this.resolve(rawToken, now, true);
    const snapshot = await this.loadReadableSnapshot(approval);
    if (approval.decided) {
      await this.loadDecision(approval);
    }
    const wheel = snapshot.tyre_report?.wheels.find(
      (entry) => entry.position === position,
    );
    if (!wheel?.photo) {
      throw new NotFoundException(ESTIMATE_APPROVAL_ERRORS.notFound);
    }
    return this.mediaStorage.generateSignedReadUrl(
      wheel.photo.storage_bucket,
      wheel.photo.storage_key,
      wheel.photo.mime_type,
      PUBLIC_TYRE_PHOTO_SIGNED_URL_TTL_SECONDS,
    );
  }

  /** The archived PDF of an estimate that was approved or declined through this link (AUT-3882). */
  async readPdf(
    rawToken: string,
    now = new Date(),
  ): Promise<WorkshopEstimatePdfStream> {
    this.assertWellFormed(rawToken);
    this.consumeTokenRate(
      rawToken,
      'read',
      ESTIMATE_APPROVAL_TOKEN_READ_LIMIT,
      now,
    );
    const approval = await this.resolve(rawToken, now, true);
    if (!approval.decided) {
      throw this.notDecidable();
    }
    await this.loadDecision(approval);
    const version = await this.prisma.workshopEstimateVersion.findFirst({
      where: { tenant_id: approval.tenantId, id: approval.versionId },
      select: { estimate: { select: { site_id: true } } },
    });
    if (!version) {
      throw this.notFound();
    }
    return this.pdfs.getPdf(
      { tenantId: approval.tenantId, siteId: version.estimate.site_id },
      approval.versionId,
    );
  }

  /** The frozen snapshot of a version that is sent, or was decided through this link. */
  private async loadReadableSnapshot(
    approval: ResolvedApproval,
  ): Promise<WorkshopEstimateSnapshot> {
    const version = await this.prisma.workshopEstimateVersion.findFirst({
      where: { tenant_id: approval.tenantId, id: approval.versionId },
      select: { status: true, snapshot: true },
    });
    if (
      !version ||
      !version.snapshot ||
      (version.status !== WorkshopEstimateStatus.SENT && !approval.decided)
    ) {
      throw this.notDecidable();
    }
    return version.snapshot as WorkshopEstimateSnapshot;
  }

  private async hasDistanceContract(
    approval: ResolvedApproval,
  ): Promise<boolean> {
    const contract = await this.prisma.workshopDistanceContract.findFirst({
      where: {
        tenant_id: approval.tenantId,
        approval: { approval_token_id: approval.tokenId },
      },
      select: { id: true },
    });
    return contract !== null;
  }

  private async loadDecision(
    approval: ResolvedApproval,
  ): Promise<PublicEstimateRecordedDecision> {
    const evidence = await this.prisma.workshopEstimateApproval.findFirst({
      where: {
        tenant_id: approval.tenantId,
        workshop_estimate_version_id: approval.versionId,
        approval_token_id: approval.tokenId,
      },
      orderBy: { decided_at: 'desc' },
      select: { decision: true, decided_at: true },
    });
    if (
      !evidence ||
      (evidence.decision !== EstimateApprovalDecision.APPROVED &&
        evidence.decision !== EstimateApprovalDecision.DECLINED)
    ) {
      throw this.notDecidable();
    }
    return {
      decision: evidence.decision,
      decided_at: evidence.decided_at.toISOString(),
    };
  }

  async decide(
    rawToken: string,
    dto: PublicEstimateDecisionDto,
    request: PublicApprovalRequestMeta,
    now = new Date(),
  ): Promise<PublicEstimateDecisionResult> {
    this.assertWellFormed(rawToken);
    this.consumeTokenRate(
      rawToken,
      'decision',
      ESTIMATE_APPROVAL_TOKEN_DECISION_LIMIT,
      now,
    );
    const input = decisionInput(dto);
    const approval = await this.resolve(rawToken, now);
    const version = await this.loadDecidableVersion(approval);
    const selection = partialApprovalOf(
      version.snapshot,
      input.approve ? dto.declined_task_keys : undefined,
    );
    const confirmation = await this.prisma.$transaction(async (tx) => {
      const closed = await lockOrderAndCheckClosed(
        tx,
        approval.tenantId,
        version.workshop_order_id,
      );
      if (closed) {
        throw this.orderClosed();
      }
      const terms = input.approve
        ? await this.distance.assertOrderableInTx(tx, {
            tenantId: approval.tenantId,
            orderId: version.workshop_order_id,
            snapshot: version.snapshot,
            textSha256: dto.withdrawal_text_sha256,
            earlyStartRequested: dto.early_start_requested,
          })
        : null;
      return this.recordDecision(
        tx,
        approval,
        version,
        { ...input, selection, terms },
        request,
        now,
      );
    });
    await this.confirmations.wakeUp(
      confirmation?.id ?? null,
      approval.tenantId,
    );
    await this.estimateRealtime.emitVersion(
      approval.tenantId,
      approval.versionId,
    );
    await runEstimateDecidedConsumerAfterCommit(
      this.estimateDecidedConsumer,
      this.estimateDecidedConsumerWakeUps,
      approval.tenantId,
      now,
    );
    return {
      decision: input.approve ? 'APPROVED' : 'DECLINED',
      decided_at: now.toISOString(),
      confirmation_email: confirmation?.recipientEmail ?? null,
    };
  }

  /**
   * One transaction: the token is consumed, the version moves out of SENT, the evidence row is written, and the audit
   * row and the domain event follow it (ADR-0025 §7, AUT-355).
   */
  private async recordDecision(
    tx: Prisma.TransactionClient,
    approval: ResolvedApproval,
    version: DecidableVersion,
    input: DecisionInput & {
      selection: PartialApproval;
      terms: DistanceContractTerms | null;
    },
    request: PublicApprovalRequestMeta,
    now: Date,
  ): Promise<QueuedConfirmation | null> {
    await this.consumeToken(tx, approval, now);
    await this.moveVersion(tx, approval, input.approve);
    await this.signatures?.cancelDecidedInTx(tx, {
      tenantId: approval.tenantId,
      versionId: approval.versionId,
      actorUserId: null,
    });
    await this.partialApprovals.applyInTx(tx, {
      tenantId: approval.tenantId,
      siteId: version.site_id,
      orderId: version.workshop_order_id,
      versionId: approval.versionId,
      decidedAt: now,
      selection: input.selection,
      approved: input.approve,
      actorUserId: null,
    });
    const created = await this.createEvidence(
      tx,
      approval,
      version,
      input,
      request,
      now,
    );
    await this.recordAuditAndEvent(
      tx,
      approval,
      version,
      input,
      created.id,
      now,
    );
    if (!input.approve) return null;
    const confirmation = {
      tenantId: approval.tenantId,
      versionId: approval.versionId,
      approvalId: created.id,
      channel: EstimateApprovalChannel.LINK,
      approvedAt: now,
    };
    if (!input.terms) {
      return this.confirmations.queueInTx(tx, confirmation);
    }
    await this.distance.recordInTx(tx, {
      ...input.terms,
      tenantId: approval.tenantId,
      approvalId: created.id,
      orderId: version.workshop_order_id,
      countryIso: version.snapshot.seller.country_iso,
      shownLanguage: input.legalLanguage,
      timeZone: version.time_zone,
      concludedAt: now,
    });
    const mail = await this.confirmations.queueInTx(tx, {
      ...confirmation,
      distanceContract: input.terms,
    });
    // No distance contract without the information on a durable medium: the whole decision rolls back.
    if (!mail) {
      throw new ConflictException(ESTIMATE_APPROVAL_ERRORS.remoteOnly);
    }
    return mail;
  }

  private async loadDecidableVersion(
    approval: ResolvedApproval,
  ): Promise<DecidableVersion> {
    const version = await this.prisma.workshopEstimateVersion.findFirst({
      where: { tenant_id: approval.tenantId, id: approval.versionId },
      select: {
        status: true,
        snapshot: true,
        snapshot_sha256: true,
        pdf_sha256: true,
        legal_text_version: true,
        legal_text_sha256: true,
        total_gross: true,
        estimate: {
          select: {
            workshop_order_id: true,
            site_id: true,
            site: { select: { timezone: true } },
          },
        },
      },
    });
    if (
      !version ||
      version.status !== WorkshopEstimateStatus.SENT ||
      !version.snapshot ||
      !version.snapshot_sha256 ||
      !version.legal_text_version ||
      !version.legal_text_sha256
    ) {
      throw this.notDecidable();
    }
    return {
      snapshot: version.snapshot as WorkshopEstimateSnapshot,
      snapshot_sha256: version.snapshot_sha256,
      pdf_sha256: version.pdf_sha256,
      legal_text_version: version.legal_text_version,
      legal_text_sha256: version.legal_text_sha256,
      total_gross: version.total_gross,
      workshop_order_id: version.estimate.workshop_order_id,
      site_id: version.estimate.site_id,
      time_zone: version.estimate.site.timezone,
    };
  }

  private async consumeToken(
    tx: Prisma.TransactionClient,
    approval: ResolvedApproval,
    now: Date,
  ): Promise<void> {
    const consumed = await tx.workshopEstimateApprovalToken.updateMany({
      where: {
        tenant_id: approval.tenantId,
        id: approval.tokenId,
        consumed_at: null,
        invalidated_at: null,
        expires_at: { gt: now },
      },
      data: { consumed_at: now },
    });
    if (consumed.count !== 1) {
      throw this.unavailable();
    }
  }

  /** Guarded by SENT: a concurrent decision or supersession makes this update match nothing. */
  private async moveVersion(
    tx: Prisma.TransactionClient,
    approval: ResolvedApproval,
    approve: boolean,
  ): Promise<void> {
    const moved = await tx.workshopEstimateVersion.updateMany({
      where: {
        tenant_id: approval.tenantId,
        id: approval.versionId,
        status: WorkshopEstimateStatus.SENT,
      },
      data: {
        status: approve
          ? WorkshopEstimateStatus.APPROVED
          : WorkshopEstimateStatus.DECLINED,
      },
    });
    if (moved.count !== 1) {
      throw this.notDecidable();
    }
  }

  private createEvidence(
    tx: Prisma.TransactionClient,
    approval: ResolvedApproval,
    version: DecidableVersion,
    input: DecisionInput & { selection: PartialApproval },
    request: PublicApprovalRequestMeta,
    now: Date,
  ) {
    return tx.workshopEstimateApproval.create({
      data: {
        tenant_id: approval.tenantId,
        workshop_estimate_version_id: approval.versionId,
        approval_token_id: approval.tokenId,
        channel: EstimateApprovalChannel.LINK,
        decision: decisionOf(input),
        decided_at: now,
        content_sha256: version.snapshot_sha256,
        pdf_sha256: version.pdf_sha256,
        legal_text_version: version.legal_text_version,
        legal_text_sha256: version.legal_text_sha256,
        ...legalLanguageEvidence(version.snapshot, input.legalLanguage),
        recipient_email: version.snapshot.customer.email ?? null,
        typed_full_name: input.approve ? input.typedFullName : null,
        legal_blocks_accepted: input.approve,
        b2c_declaration_accepted: input.approve,
        ip_address: truncate(request.ip, MAX_IP_LENGTH),
        user_agent: truncate(request.userAgent, MAX_USER_AGENT_LENGTH),
        accept_language: truncate(
          request.acceptLanguage,
          MAX_ACCEPT_LANGUAGE_LENGTH,
        ),
        amount_quoted_gross: input.selection.declinedTaskIds.length
          ? new Prisma.Decimal(input.selection.approvedGross)
          : version.total_gross,
        decline_reason: input.declineReason,
        decline_comment: input.declineComment,
      },
      select: { id: true },
    });
  }

  private async recordAuditAndEvent(
    tx: Prisma.TransactionClient,
    approval: ResolvedApproval,
    version: DecidableVersion,
    input: DecisionInput,
    approvalId: string,
    now: Date,
  ): Promise<void> {
    const decision = decisionOf(input);
    await this.audit.recordTenantMutation(
      {
        entityType: 'WorkshopEstimateApproval',
        entityId: approvalId,
        action: AuditLogAction.CREATE,
        actorType: AuditActorType.SYSTEM,
        source: 'public-estimate-approval',
        after: {
          workshop_estimate_version_id: approval.versionId,
          decision,
          channel: EstimateApprovalChannel.LINK,
          decided_at: now.toISOString(),
          content_sha256: version.snapshot_sha256,
          ...(input.declineReason
            ? { decline_reason: input.declineReason }
            : {}),
        },
      },
      tx,
    );
    await appendEstimateDecisionDomainEvent(tx, {
      tenantId: approval.tenantId,
      siteId: version.site_id,
      approvalId,
      versionId: approval.versionId,
      workshopOrderId: version.workshop_order_id,
      decision,
      decidedAt: now,
      traceId: this.requestContext.getTraceId() ?? approvalId,
      domainEventStore: this.domainEventStore,
    });
  }

  /** The issued link of a token; from here on the request runs in its tenant. Unknown tokens answer 404. */
  private async findLink(rawToken: string) {
    const row = await this.lookup.findByTokenHash(hashApprovalToken(rawToken));
    if (!row) {
      throw this.notFound();
    }
    this.tenantContext.setPublicEstimateApprovalTenant(row.tenant_id);
    return row;
  }

  /**
   * Finds the token, sets the tenant for the rest of the request, and checks that the link can still be used.
   * Unknown tokens and tokens of a deactivated tenant answer 404. An expired version or token, a superseded version and a used or invalidated token
   * each answer their own 410 code. A version that is no longer SENT for another reason answers 409. A version
   * past valid_until is marked EXPIRED here. With `allowDecided` (reads only), a version that the customer
   * approved or declined stays readable although its token is used (an invalidated token is rejected first); a decision always needs a SENT version.
   */
  private async resolve(
    rawToken: string,
    now: Date,
    allowDecided = false,
  ): Promise<ResolvedApproval> {
    const row = await this.findLink(rawToken);

    const version = await this.prisma.workshopEstimateVersion.findFirst({
      where: {
        tenant_id: row.tenant_id,
        id: row.workshop_estimate_version_id,
      },
      select: {
        status: true,
        valid_until: true,
        estimate: {
          select: {
            workshop_order: { select: DISTANCE_ORDER_SELECT },
            site: { select: { legal_entity: { select: { phone: true } } } },
          },
        },
      },
    });
    if (!version) {
      throw this.notFound();
    }
    this.rejectClosedOrder(version);
    await this.rejectEndedVersion(row, version, now);
    const resolved = {
      tokenId: row.id,
      tenantId: row.tenant_id,
      versionId: row.workshop_estimate_version_id,
      order: version.estimate.workshop_order,
      workshopPhone: phoneOrNull(version.estimate.site.legal_entity.phone),
    };
    // A decided link ends with the token, at the version's valid_until (ADR-0025 §7).
    if (row.expires_at.getTime() <= now.getTime()) {
      throw this.expired();
    }
    if (row.invalidated_at !== null) {
      throw this.unavailable();
    }
    if (
      allowDecided &&
      (version.status === WorkshopEstimateStatus.APPROVED ||
        version.status === WorkshopEstimateStatus.DECLINED)
    ) {
      return { ...resolved, decided: true };
    }
    if (row.consumed_at !== null) {
      throw this.unavailable();
    }
    if (version.status !== WorkshopEstimateStatus.SENT) {
      throw this.notDecidable();
    }

    return { ...resolved, decided: false };
  }

  /** A version without a recorded answer ends with its order (AUT-3873). Decided versions stay readable. */
  private rejectClosedOrder(version: {
    status: WorkshopEstimateStatus;
    estimate: { workshop_order: { status: WorkshopOrderStatus } };
  }): void {
    if (
      version.status !== WorkshopEstimateStatus.APPROVED &&
      version.status !== WorkshopEstimateStatus.DECLINED &&
      isOrderClosedForDecision(version.estimate.workshop_order.status)
    ) {
      throw this.orderClosed();
    }
  }

  /**
   * A version that ended answers 410 with its own code. The token expires at the same instant as the version's
   * validity, so a sent version past valid_until is marked EXPIRED here, before the token's own expiry answers.
   */
  private async rejectEndedVersion(
    row: PublicEstimateApprovalTokenRow,
    version: { status: WorkshopEstimateStatus; valid_until: Date | null },
    now: Date,
  ): Promise<void> {
    if (
      version.status === WorkshopEstimateStatus.SENT &&
      version.valid_until !== null &&
      version.valid_until.getTime() <= now.getTime()
    ) {
      await this.prisma.workshopEstimateVersion.updateMany({
        where: {
          tenant_id: row.tenant_id,
          id: row.workshop_estimate_version_id,
          status: WorkshopEstimateStatus.SENT,
        },
        data: { status: WorkshopEstimateStatus.EXPIRED },
      });
      throw this.expired();
    }
    if (version.status === WorkshopEstimateStatus.SUPERSEDED) {
      throw this.superseded();
    }
    if (version.status === WorkshopEstimateStatus.EXPIRED) {
      throw this.expired();
    }
  }

  /** A raw token has a fixed shape. Anything else is not found, and it is not counted against a link. */
  private assertWellFormed(rawToken: string): void {
    if (!ESTIMATE_APPROVAL_TOKEN_PATTERN.test(rawToken)) {
      throw this.notFound();
    }
  }

  private consumeTokenRate(
    rawToken: string,
    kind: 'read' | 'quote' | 'decision' | 'question',
    limit: number,
    now: Date,
  ): void {
    const key = `${kind}:${hashApprovalToken(rawToken)}`;
    if (
      !this.limiter.consume(
        key,
        limit,
        ESTIMATE_APPROVAL_TOKEN_WINDOW_MS,
        now.getTime(),
      )
    ) {
      throw new HttpException(
        ESTIMATE_APPROVAL_ERRORS.rateLimited,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private notFound(): NotFoundException {
    return new NotFoundException(ESTIMATE_APPROVAL_ERRORS.notFound);
  }

  private expired(): GoneException {
    return new GoneException(ESTIMATE_APPROVAL_ERRORS.expired);
  }

  private superseded(): GoneException {
    return new GoneException(ESTIMATE_APPROVAL_ERRORS.superseded);
  }

  private orderClosed(): GoneException {
    return new GoneException(ESTIMATE_APPROVAL_ERRORS.orderClosed);
  }

  private unavailable(): GoneException {
    return new GoneException(ESTIMATE_APPROVAL_ERRORS.unavailable);
  }

  private notDecidable(): ConflictException {
    return new ConflictException(ESTIMATE_APPROVAL_ERRORS.notDecidable);
  }
}

function truncate(value: string | null, max: number): string | null {
  if (value === null) {
    return null;
  }
  return value.slice(0, max);
}

type DecisionInput = {
  approve: boolean;
  typedFullName: string;
  legalLanguage: DisplayLanguage | null;
  declineReason: EstimateDeclineReason | null;
  declineComment: string | null;
};

/**
 * Which language version of the legal texts was confirmed, plus the version and checksum of the
 * translation next to the German ones (AUT-3884). Without a frozen translation the page shows German.
 */
function legalLanguageEvidence(
  snapshot: WorkshopEstimateSnapshot,
  shown: DisplayLanguage | null,
) {
  const translation = snapshot.legal_en;
  return {
    legal_language: shown && (translation ? shown : 'de'),
    legal_translation_version: translation?.text_version ?? null,
    legal_translation_sha256: translation?.text_sha256 ?? null,
  };
}

/** The version as the decision needs it, read once the link has been resolved and the version is SENT. */
type DecidableVersion = {
  snapshot: WorkshopEstimateSnapshot;
  snapshot_sha256: string;
  pdf_sha256: string | null;
  legal_text_version: string;
  legal_text_sha256: string;
  total_gross: Prisma.Decimal | null;
  workshop_order_id: string;
  site_id: string;
  time_zone: string;
};

/** Vorname and Nachname (AUT-3885); a single word such as "xx" is no proof of who ordered. */
function isFirstAndLastName(name: string): boolean {
  return name.split(/\s+/).filter((part) => part.length >= 2).length >= 2;
}

/** The customer's answer. Approval needs both confirmations and a typed name (ADR-0025 §7). */
function decisionInput(dto: PublicEstimateDecisionDto): DecisionInput {
  const approve = dto.decision === PublicEstimateDecision.APPROVE;
  const typedFullName = dto.typed_full_name?.trim() ?? '';
  if (
    approve &&
    (!dto.legal_blocks_accepted ||
      !dto.b2c_declaration_accepted ||
      !isFirstAndLastName(typedFullName))
  ) {
    throw new UnprocessableEntityException(ESTIMATE_APPROVAL_ERRORS.incomplete);
  }
  return {
    approve,
    typedFullName,
    legalLanguage: dto.legal_language ?? null,
    ...declineOf(dto, approve),
  };
}

/** The optional reason and comment are only kept with a decline. */
function declineOf(dto: PublicEstimateDecisionDto, approve: boolean) {
  if (approve) {
    return { declineReason: null, declineComment: null };
  }
  return {
    declineReason: dto.decline_reason ?? null,
    declineComment: dto.decline_comment?.trim() || null,
  };
}

/** The texts only matter while the customer can still order. */
function termsToShow(
  online: OnlineOrderMode,
  decided: boolean,
): PublicDistanceContractTerms | null {
  if (decided || online.mode !== 'DISTANCE') {
    return null;
  }
  const { sha256, de, en } = online.texts;
  return { text_sha256: sha256, de, en };
}

function phoneOrNull(phone: string | null): string | null {
  return phone?.trim() || null;
}

function decisionOf(input: DecisionInput): EstimateApprovalDecision {
  return input.approve
    ? EstimateApprovalDecision.APPROVED
    : EstimateApprovalDecision.DECLINED;
}
