import { Injectable, Logger } from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  EstimateApprovalChannel,
  NotificationChannel,
  NotificationEventType,
  NotificationRecipientKind,
  type Prisma,
} from '@prisma/client';
import { resolveCustomerDocumentLanguage } from '../common/i18n/customer-document-language.js';
import type { DisplayLanguage } from '../common/i18n/display-language.js';
import { buildEmailGreeting } from '../customer/customer-salutation.js';
import { NotificationCloudTasksService } from '../notifications/notification-cloud-tasks.service.js';
import { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import { renderEstimateApprovalConfirmedEmail } from '../notifications/templates/customer-email-templates.js';
import type { DistanceContractTerms } from './distance-contract/distance-contract.service.js';
import { wakeUpAfterCommit } from './workshop-estimate-email-queue.js';
import { resolveEstimateRecipient } from './workshop-estimate-recipient.js';
import { selectEstimate } from './workshop-estimate-selection.js';
import type { WorkshopEstimateSnapshot } from './workshop-estimate-snapshot.js';
import { isCustomerEstimateSendEnabled } from './workshop-estimate.constants.js';
import {
  CONFIRMATION_SKIPPED_AUDIT_ENTITY,
  CONFIRMATION_SKIPPED_AUDIT_SOURCE,
} from './workshop-estimate-confirmation.constants.js';
import { resolveCustomerEmailRecipient } from './workshop-order-ready-customer-email.js';

/** An English reader gets the translation first; the German original always follows. */
function distanceMailOf(terms: DistanceContractTerms, locale: DisplayLanguage) {
  const { de, en } = terms.texts;
  return {
    texts: locale === 'en' && en ? [en, de] : [de],
    earlyStartRequested: terms.earlyStartRequested,
  };
}

/** Approvals the customer gets a written confirmation for (AUT-3882). */
const CONFIRMED_CHANNELS: ReadonlySet<EstimateApprovalChannel> = new Set([
  EstimateApprovalChannel.LINK,
  EstimateApprovalChannel.PHONE,
]);

export type EstimateConfirmationInput = {
  tenantId: string;
  versionId: string;
  approvalId: string;
  channel: EstimateApprovalChannel;
  approvedAt: Date;
  /** AUT-4239: a remote order; the mail then carries the withdrawal information and the model form. */
  distanceContract?: DistanceContractTerms;
};

/** The mail written for this decision: the outbox row to wake and the address it goes to. */
export type QueuedConfirmation = { id: string; recipientEmail: string };

/**
 * The customer's confirmation of an approved estimate (AUT-3882). The outbox row is written in the decision's
 * transaction, so a repeated decision, which never commits, adds no second mail. Without a confirmed address no
 * mail is written and the order's timeline says so. Gated like the estimate email itself, whose wording it shares.
 */
@Injectable()
export class WorkshopEstimateConfirmationService {
  private readonly logger = new Logger(
    WorkshopEstimateConfirmationService.name,
  );

  constructor(
    private readonly outbox: NotificationOutboxService,
    private readonly wakeUps: NotificationCloudTasksService,
  ) {}

  /** Returns the written mail, or null when no mail was written. */
  async queueInTx(
    tx: Prisma.TransactionClient,
    input: EstimateConfirmationInput,
  ): Promise<QueuedConfirmation | null> {
    if (
      !isCustomerEstimateSendEnabled() ||
      !CONFIRMED_CHANNELS.has(input.channel)
    ) {
      return null;
    }
    const version = await tx.workshopEstimateVersion.findFirst({
      where: { tenant_id: input.tenantId, id: input.versionId },
      select: {
        version: true,
        snapshot: true,
        declined_task_ids: true,
        legal_entity_id: true,
        estimate: {
          select: {
            estimate_number: true,
            workshop_order_id: true,
            workshop_order: {
              select: {
                approver_kind: true,
                customer: true,
                bill_to_customer: true,
                approver_customer: true,
              },
            },
          },
        },
      },
    });
    const snapshot = version?.snapshot as
      WorkshopEstimateSnapshot | null | undefined;
    if (!version || !snapshot) {
      return null;
    }
    const recipient = resolveCustomerEmailRecipient(
      resolveEstimateRecipient(version.estimate.workshop_order),
    );
    if (!recipient.ok) {
      await this.recordSkipped(tx, input, recipient.code);
      return null;
    }
    const tenant = await tx.tenant.findFirst({
      where: { id: input.tenantId },
      select: { default_locale: true },
    });
    const documentLocale = resolveCustomerDocumentLanguage(
      { preferred_language: recipient.customer.preferred_language ?? null },
      tenant?.default_locale ?? 'de',
    );
    const email = this.render({
      recipientEmail: recipient.recipientEmail,
      senderName: snapshot.seller.name,
      estimateNumber: version.estimate.estimate_number,
      version: version.version,
      // AUT-3886: a partial approval confirms the approved part, not the sent total.
      totalGross: selectEstimate(snapshot, version.declined_task_ids).totals
        .total_gross,
      approvedAt: input.approvedAt,
      documentLocale,
      greeting: buildEmailGreeting(recipient.customer, documentLocale),
      distanceContract: input.distanceContract
        ? distanceMailOf(input.distanceContract, documentLocale)
        : undefined,
    });
    if (!email) {
      return null;
    }
    const enqueued = await this.outbox.enqueueInTx(tx, {
      tenantId: input.tenantId,
      eventType: NotificationEventType.CUSTOMER_ESTIMATE_APPROVAL_CONFIRMED,
      // Per decision: a version can be approved again after a withdrawal (AUT-3892).
      occurrenceId: input.approvalId,
      channel: NotificationChannel.EMAIL,
      recipientKind: NotificationRecipientKind.CUSTOMER,
      recipientKey: `customer:${recipient.customer.id}`,
      workshopOrderId: version.estimate.workshop_order_id,
      sourceEntityType: 'WorkshopEstimateVersion',
      sourceEntityId: input.versionId,
      consentPurpose: 'ORDER_COMMUNICATION',
      controllerLegalEntityId: version.legal_entity_id ?? undefined,
      email,
      payload: { customer_id: recipient.customer.id },
    });
    if (enqueued.blocked) {
      await this.recordSkipped(tx, input, enqueued.reason);
      return null;
    }
    return { id: enqueued.id, recipientEmail: recipient.recipientEmail };
  }

  async wakeUp(outboxId: string | null, tenantId: string): Promise<void> {
    if (outboxId) {
      await wakeUpAfterCommit(this.wakeUps, outboxId, tenantId);
    }
  }

  /** The decision counts even if the copy cannot be written from the seller details. */
  private render(
    input: Parameters<typeof renderEstimateApprovalConfirmedEmail>[0],
  ) {
    try {
      return renderEstimateApprovalConfirmedEmail(input);
    } catch (error) {
      this.logger.warn(
        `Could not write the estimate approval confirmation: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      return null;
    }
  }

  private async recordSkipped(
    tx: Prisma.TransactionClient,
    input: EstimateConfirmationInput,
    reason: string,
  ): Promise<void> {
    await tx.auditLog.create({
      data: {
        tenant_id: input.tenantId,
        entity_type: CONFIRMATION_SKIPPED_AUDIT_ENTITY,
        entity_id: input.approvalId,
        action: AuditLogAction.CREATE,
        actor_type: AuditActorType.SYSTEM,
        source: CONFIRMATION_SKIPPED_AUDIT_SOURCE,
        after: {
          workshop_estimate_version_id: input.versionId,
          reason_code: reason,
        },
      },
    });
  }
}
