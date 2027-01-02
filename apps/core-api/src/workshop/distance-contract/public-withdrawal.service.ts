import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  NotificationChannel,
  NotificationEventType,
  NotificationRecipientKind,
  TenantMemberRole,
  type Prisma,
} from '@prisma/client';
import { AuditService } from '../../audit/audit.service.js';
import {
  loadTenantDefaultLocale,
  resolveCustomerDocumentLanguage,
} from '../../common/i18n/customer-document-language.js';
import type { DisplayLanguage } from '../../common/i18n/display-language.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { buildEmailGreeting } from '../../customer/customer-salutation.js';
import { EstimateRealtimeService } from '../../dashboard-realtime/estimate-realtime.service.js';
import { NotificationCloudTasksService } from '../../notifications/notification-cloud-tasks.service.js';
import { NotificationOutboxService } from '../../notifications/notification-outbox.service.js';
import { renderWithdrawalReceiptEmail } from '../../notifications/templates/customer-email-templates.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { resolveTaskAssignee } from '../../staff-task/responsible-person.js';
import { fromDayString, siteClock } from '../../staff-task/staff-task.time.js';
import {
  ESTIMATE_APPROVAL_ERRORS,
  ESTIMATE_APPROVAL_TOKEN_DECISION_LIMIT,
  ESTIMATE_APPROVAL_TOKEN_PATTERN,
  ESTIMATE_APPROVAL_TOKEN_READ_LIMIT,
  ESTIMATE_APPROVAL_TOKEN_WINDOW_MS,
} from '../public-estimate-approval/public-estimate-approval.constants.js';
import { PublicEstimateApprovalLookup } from '../public-estimate-approval/public-estimate-approval.lookup.js';
import { PublicEstimateApprovalRateLimiter } from '../public-estimate-approval/public-estimate-approval.rate-limit.js';
import { hashApprovalToken } from '../workshop-estimate-approval-token.helpers.js';
import { wakeUpAfterCommit } from '../workshop-estimate-email-queue.js';
import { lockOrderAndCheckClosed } from '../workshop-estimate-order-closed.js';
import type { WorkshopEstimateSnapshot } from '../workshop-estimate-snapshot.js';
import { resolveCustomerEmailRecipient } from '../workshop-order-ready-customer-email.js';

/** The withdrawal of the order behind a link; null when the link belongs to no distance contract. */
export type PublicWithdrawalStatus = {
  withdrawal: {
    /** First instant after the period. */
    ends_at: string;
    /** Whether the order can still be withdrawn from. */
    open: boolean;
    withdrawn_at: string | null;
    /** The receipt mail was written; false means the page is the only receipt. */
    receipt_email: boolean;
    order_number: string;
    plate: string | null;
    /** What the customer confirms with the withdrawal (§ 13a Abs. 3 FAGG): name and where the receipt goes. */
    customer_name: string;
    receipt_address: string | null;
  } | null;
};

export type WithdrawalRequestMeta = {
  ip: string | null;
  userAgent: string | null;
};

const TASK_COPY = {
  de: {
    title: 'Widerruf zum Auftrag',
    noReceipt: 'Keine Eingangsbestätigung per E-Mail, bitte selbst bestätigen.',
  },
  en: {
    title: 'Withdrawal from order',
    noReceipt: 'No receipt was mailed, please confirm it yourself.',
  },
};

const CONTRACT_SELECT = {
  id: true,
  withdrawn_at: true,
  withdrawal_ends_at: true,
  withdrawal_receipt_skip_code: true,
  workshop_order_id: true,
  approval: {
    select: {
      workshop_estimate_version_id: true,
      revoked_at: true,
      version: {
        select: {
          snapshot: true,
          sent_by_user_id: true,
          legal_entity_id: true,
          estimate: {
            select: { site_id: true, site: { select: { timezone: true } } },
          },
        },
      },
    },
  },
  concluding_customer_id: true,
  workshop_order: {
    select: { customer_id: true, service_advisor_id: true },
  },
} satisfies Prisma.WorkshopDistanceContractSelect;

type Contract = Prisma.WorkshopDistanceContractGetPayload<{
  select: typeof CONTRACT_SELECT;
}>;

/**
 * "Vertrag widerrufen" on the customer's link (AUT-4239). It needs no login and does not end with the link: an
 * expired or replaced link, and a closed order, can still be withdrawn from until the period ends.
 */
@Injectable()
export class PublicWithdrawalService {
  constructor(
    private readonly lookup: PublicEstimateApprovalLookup,
    private readonly tenantContext: TenantContextService,
    private readonly prisma: PrismaService,
    private readonly limiter: PublicEstimateApprovalRateLimiter,
    private readonly audit: AuditService,
    private readonly outbox: NotificationOutboxService,
    private readonly wakeUps: NotificationCloudTasksService,
    private readonly estimateRealtime: EstimateRealtimeService,
  ) {}

  async status(
    rawToken: string,
    now = new Date(),
  ): Promise<PublicWithdrawalStatus> {
    const link = await this.openLink(
      rawToken,
      'withdrawal-read',
      ESTIMATE_APPROVAL_TOKEN_READ_LIMIT,
      now,
    );
    const contract = await this.findContract(this.prisma, link);
    return {
      withdrawal:
        contract && isStillShown(contract, now)
          ? await this.describe(link.tenantId, contract, now)
          : null,
    };
  }

  /** Repeating it answers with the first receipt and records nothing new. */
  async withdraw(
    rawToken: string,
    request: WithdrawalRequestMeta,
    now = new Date(),
  ): Promise<PublicWithdrawalStatus> {
    const link = await this.openLink(
      rawToken,
      'withdrawal',
      ESTIMATE_APPROVAL_TOKEN_DECISION_LIMIT,
      now,
    );
    const found = await this.findContract(this.prisma, link);
    if (!found) {
      throw new HttpException(
        ESTIMATE_APPROVAL_ERRORS.withdrawalNotAvailable,
        HttpStatus.NOT_FOUND,
      );
    }
    // A repeat long after the period says as little as a read does.
    if (found.withdrawn_at && !isStillShown(found, now)) {
      return { withdrawal: null };
    }
    const mailId = await this.prisma.$transaction(async (tx) => {
      await lockOrderAndCheckClosed(tx, link.tenantId, found.workshop_order_id);
      return this.recordInTx(tx, link.tenantId, found, request, now);
    });
    if (mailId) {
      await wakeUpAfterCommit(this.wakeUps, mailId, link.tenantId);
    }
    await this.estimateRealtime.emitVersion(
      link.tenantId,
      found.approval.workshop_estimate_version_id,
    );
    const contract = await this.findContract(this.prisma, link);
    return {
      withdrawal: await this.describe(link.tenantId, contract ?? found, now),
    };
  }

  private async describe(
    tenantId: string,
    contract: Contract,
    now: Date,
  ): Promise<NonNullable<PublicWithdrawalStatus['withdrawal']>> {
    const customer = await concludingCustomer(this.prisma, tenantId, contract);
    return statusOf(contract, customer, now);
  }

  /** Returns the id of the receipt mail, or null when none was written. */
  private async recordInTx(
    tx: Prisma.TransactionClient,
    tenantId: string,
    contract: Contract,
    request: WithdrawalRequestMeta,
    now: Date,
  ): Promise<string | null> {
    const recorded = await tx.workshopDistanceContract.updateMany({
      where: {
        tenant_id: tenantId,
        id: contract.id,
        withdrawn_at: null,
        withdrawal_ends_at: { gt: now },
      },
      data: {
        withdrawn_at: now,
        withdrawal_ip_address: request.ip?.slice(0, 64) ?? null,
        withdrawal_user_agent: request.userAgent?.slice(0, 512) ?? null,
      },
    });
    if (recorded.count !== 1) {
      await this.assertAlreadyWithdrawn(tx, tenantId, contract.id);
      return null;
    }
    const receipt = await this.queueReceipt(tx, tenantId, contract, now);
    if (receipt.skipCode) {
      await tx.workshopDistanceContract.updateMany({
        where: { tenant_id: tenantId, id: contract.id },
        data: { withdrawal_receipt_skip_code: receipt.skipCode },
      });
    }
    await this.fileTask(tx, tenantId, contract, receipt.skipCode, now);
    await this.audit.recordTenantMutation(
      {
        entityType: 'WorkshopDistanceContract',
        entityId: contract.id,
        action: AuditLogAction.UPDATE,
        actorType: AuditActorType.SYSTEM,
        source: 'public-estimate-approval',
        after: { withdrawn_at: now.toISOString() },
      },
      tx,
    );
    return receipt.mailId;
  }

  private async assertAlreadyWithdrawn(
    tx: Prisma.TransactionClient,
    tenantId: string,
    id: string,
  ): Promise<void> {
    const current = await tx.workshopDistanceContract.findFirst({
      where: { tenant_id: tenantId, id },
      select: { withdrawn_at: true },
    });
    if (!current?.withdrawn_at) {
      throw new HttpException(
        ESTIMATE_APPROVAL_ERRORS.withdrawalPeriodEnded,
        HttpStatus.GONE,
      );
    }
  }

  private async queueReceipt(
    tx: Prisma.TransactionClient,
    tenantId: string,
    contract: Contract,
    now: Date,
  ): Promise<{ mailId: string | null; skipCode: string | null }> {
    const recipient = resolveCustomerEmailRecipient(
      await concludingCustomer(tx, tenantId, contract),
    );
    if (!recipient.ok) {
      return { mailId: null, skipCode: recipient.code };
    }
    const snapshot = snapshotOf(contract);
    const documentLocale: DisplayLanguage = resolveCustomerDocumentLanguage(
      { preferred_language: recipient.customer.preferred_language ?? null },
      await loadTenantDefaultLocale(tx, tenantId),
    );
    const enqueued = await this.outbox.enqueueInTx(tx, {
      tenantId,
      eventType: NotificationEventType.CUSTOMER_WITHDRAWAL_RECEIPT,
      occurrenceId: contract.id,
      channel: NotificationChannel.EMAIL,
      recipientKind: NotificationRecipientKind.CUSTOMER,
      recipientKey: `customer:${recipient.customer.id}`,
      workshopOrderId: contract.workshop_order_id,
      sourceEntityType: 'WorkshopDistanceContract',
      sourceEntityId: contract.id,
      consentPurpose: 'ORDER_COMMUNICATION',
      controllerLegalEntityId:
        contract.approval.version.legal_entity_id ?? undefined,
      email: renderWithdrawalReceiptEmail({
        recipientEmail: recipient.recipientEmail,
        senderName: snapshot.seller.name,
        orderNumber: snapshot.order.order_number,
        plate: snapshot.vehicle.plate,
        receivedAt: now,
        documentLocale,
        greeting: buildEmailGreeting(recipient.customer, documentLocale),
      }),
      payload: { customer_id: recipient.customer.id },
    });
    return enqueued.blocked
      ? { mailId: null, skipCode: enqueued.reason }
      : { mailId: enqueued.id, skipCode: null };
  }

  /** The notice to the workshop: a task for the order's advisor, else for the sender, else for the owners. */
  private async fileTask(
    tx: Prisma.TransactionClient,
    tenantId: string,
    contract: Contract,
    skipCode: string | null,
    now: Date,
  ): Promise<void> {
    const order = contract.workshop_order;
    const { site_id: siteId, site } = contract.approval.version.estimate;
    const assignee = await resolveTaskAssignee(tx, {
      tenantId,
      siteId,
      timeZone: site.timezone,
      employeeId: order.service_advisor_id,
      now,
      fallbackUserId: contract.approval.version.sent_by_user_id,
    });
    const copy = TASK_COPY[await loadTenantDefaultLocale(tx, tenantId)];
    const snapshot = snapshotOf(contract);
    const text = [
      `${copy.title} ${snapshot.order.order_number}.`,
      ...(skipCode ? [copy.noReceipt] : []),
    ].join(' ');
    const task = await tx.staffTask.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        workshop_order_id: contract.workshop_order_id,
        customer_id: order.customer_id,
        text,
        due_on: fromDayString(siteClock(site.timezone, now).day),
        ...(assignee
          ? {
              assignee_member_id: assignee.memberId,
              unread_member_ids: [assignee.memberId],
            }
          : { assignee_role: TenantMemberRole.OWNER }),
      },
    });
    await this.audit.recordTenantMutation(
      {
        entityType: 'StaffTask',
        entityId: task.id,
        action: AuditLogAction.CREATE,
        actorType: AuditActorType.SYSTEM,
        source: 'public-estimate-approval',
        after: {
          status: task.status,
          kind: task.kind,
          priority: task.priority,
          due_on: task.due_on.toISOString().slice(0, 10),
        },
      },
      tx,
    );
  }

  /** The link of a token; from here on the request runs in its tenant. Unknown tokens answer 404. */
  private async openLink(
    rawToken: string,
    kind: 'withdrawal' | 'withdrawal-read',
    limit: number,
    now: Date,
  ): Promise<{ tenantId: string; tokenId: string }> {
    if (!ESTIMATE_APPROVAL_TOKEN_PATTERN.test(rawToken)) {
      throw this.notFound();
    }
    const hash = hashApprovalToken(rawToken);
    const allowed = this.limiter.consume(
      `${kind}:${hash}`,
      limit,
      ESTIMATE_APPROVAL_TOKEN_WINDOW_MS,
      now.getTime(),
    );
    if (!allowed) {
      throw new HttpException(
        ESTIMATE_APPROVAL_ERRORS.rateLimited,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const row = await this.lookup.findByTokenHash(hash);
    if (!row) {
      throw this.notFound();
    }
    this.tenantContext.setPublicEstimateApprovalTenant(row.tenant_id);
    return { tenantId: row.tenant_id, tokenId: row.id };
  }

  /**
   * The contract of this link. If staff revoked that decision and the customer ordered the version again, the
   * old link acts on the order that exists now.
   */
  private async findContract(
    client: Pick<Prisma.TransactionClient, 'workshopDistanceContract'>,
    link: { tenantId: string; tokenId: string },
  ): Promise<Contract | null> {
    const own = await client.workshopDistanceContract.findFirst({
      where: {
        tenant_id: link.tenantId,
        approval: { approval_token_id: link.tokenId },
      },
      select: CONTRACT_SELECT,
    });
    if (!own?.approval.revoked_at || own.withdrawn_at) {
      return own;
    }
    const current = await client.workshopDistanceContract.findFirst({
      where: {
        tenant_id: link.tenantId,
        approval: {
          workshop_estimate_version_id:
            own.approval.workshop_estimate_version_id,
          revoked_at: null,
        },
      },
      orderBy: { concluded_at: 'desc' },
      select: CONTRACT_SELECT,
    });
    return current ?? own;
  }

  private notFound(): HttpException {
    return new HttpException(
      ESTIMATE_APPROVAL_ERRORS.notFound,
      HttpStatus.NOT_FOUND,
    );
  }
}

/** How long after the period a link still shows the receipt of a withdrawal. */
const RECEIPT_SHOWN_MS = 30 * 24 * 60 * 60 * 1000;

/** A link says nothing about the order once there is nothing left to do with it. */
function isStillShown(contract: Contract, now: Date): boolean {
  const end = contract.withdrawal_ends_at.getTime();
  const shownUntil = contract.withdrawn_at ? end + RECEIPT_SHOWN_MS : end;
  return now.getTime() < shownUntil;
}

function snapshotOf(contract: Contract): WorkshopEstimateSnapshot {
  return contract.approval.version
    .snapshot as unknown as WorkshopEstimateSnapshot;
}

/** Who concluded the contract: staff may name another approver or payer on the order afterwards. */
function concludingCustomer(
  client: Pick<Prisma.TransactionClient, 'customer'>,
  tenantId: string,
  contract: Contract,
) {
  return client.customer.findFirst({
    where: { tenant_id: tenantId, id: contract.concluding_customer_id },
  });
}

type ConcludingCustomer = Awaited<ReturnType<typeof concludingCustomer>>;

function statusOf(
  contract: Contract,
  customer: ConcludingCustomer,
  now: Date,
): NonNullable<PublicWithdrawalStatus['withdrawal']> {
  const snapshot = snapshotOf(contract);
  return {
    ends_at: contract.withdrawal_ends_at.toISOString(),
    open:
      !contract.withdrawn_at &&
      contract.withdrawal_ends_at.getTime() > now.getTime(),
    withdrawn_at: contract.withdrawn_at?.toISOString() ?? null,
    receipt_email:
      !!contract.withdrawn_at && !contract.withdrawal_receipt_skip_code,
    order_number: snapshot.order.order_number,
    plate: snapshot.vehicle.plate,
    ...partyOf(customer),
  };
}

/** The address is masked: the link may have been forwarded. */
function partyOf(customer: ConcludingCustomer): {
  customer_name: string;
  receipt_address: string | null;
} {
  const recipient = resolveCustomerEmailRecipient(customer);
  return {
    customer_name: [customer?.first_name, customer?.last_name]
      .filter(Boolean)
      .join(' '),
    receipt_address: recipient.ok
      ? recipient.recipientEmail.replace(/^(.)[^@]*/, '$1***')
      : null,
  };
}
