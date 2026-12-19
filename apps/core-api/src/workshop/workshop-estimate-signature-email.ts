import { UnprocessableEntityException } from '@nestjs/common';
import {
  NotificationChannel,
  NotificationEventType,
  NotificationRecipientKind,
} from '@prisma/client';
import type { Prisma, SignatureRequest } from '@prisma/client';
import { resolveCustomerDocumentLanguage } from '../common/i18n/customer-document-language.js';
import { buildEmailGreeting } from '../customer/customer-salutation.js';
import type { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import { renderEstimateSignatureLinkEmail } from '../notifications/templates/customer-email-templates.js';
import type { WorkshopEstimateSnapshot } from './workshop-estimate-snapshot.js';

/**
 * Queues the signing-link email of a `LINK_EMAIL` request in the caller's transaction (ADR-0049 §3.4): sender is the
 * seller legal entity, the outbox applies the contact guard and suppression. A reminder gets its own idempotency key
 * (`<request>:reminder:<n>`), so it is never swallowed as a duplicate of the first mail. Returns the outbox row id,
 * or null when the contact guard blocked the mail.
 */
export async function queueEstimateSignatureLinkInTx(
  tx: Prisma.TransactionClient,
  outbox: NotificationOutboxService,
  request: SignatureRequest,
  input: { signingUrl: string; reminder: boolean; now: Date },
): Promise<string | null> {
  const version = await tx.workshopEstimateVersion.findFirst({
    where: {
      id: request.workshop_estimate_version_id ?? '',
      tenant_id: request.tenant_id,
    },
    select: { snapshot: true, valid_until: true },
  });
  const customer = await tx.customer.findFirst({
    where: { id: request.customer_id, tenant_id: request.tenant_id },
  });
  const tenant = await tx.tenant.findFirst({
    where: { id: request.tenant_id },
    select: { default_locale: true },
  });
  const snapshot = version?.snapshot as WorkshopEstimateSnapshot | null;
  if (!version || !customer || !snapshot || !request.recipient_email) {
    throw new UnprocessableEntityException({
      code: 'SIGNATURE_LINK_EMAIL_INCOMPLETE',
      message: 'The signing-link email cannot be written for this request.',
    });
  }
  const documentLocale = resolveCustomerDocumentLanguage(
    { preferred_language: customer.preferred_language ?? null },
    tenant?.default_locale ?? 'de',
  );
  const draft = renderEstimateSignatureLinkEmail({
    recipientEmail: request.recipient_email,
    senderName: snapshot.seller.name,
    estimateNumber: snapshot.document.estimate_number,
    vehicleLabel: `${snapshot.vehicle.make} ${snapshot.vehicle.model}`.trim(),
    signingUrl: input.signingUrl,
    validUntil: version.valid_until ?? new Date(snapshot.document.valid_until),
    reminder: input.reminder,
    documentLocale,
    greeting: buildEmailGreeting(customer, documentLocale),
  });
  const enqueued = await outbox.enqueueInTx(
    tx,
    {
      tenantId: request.tenant_id,
      eventType: NotificationEventType.CUSTOMER_ESTIMATE_SIGNATURE_LINK,
      occurrenceId: input.reminder
        ? `${request.id}:reminder:${request.remind_count + 1}`
        : request.id,
      channel: NotificationChannel.EMAIL,
      recipientKind: NotificationRecipientKind.CUSTOMER,
      recipientKey: `customer:${customer.id}`,
      workshopOrderId: request.workshop_order_id,
      sourceEntityType: 'SignatureRequest',
      sourceEntityId: request.id,
      consentPurpose: 'ORDER_COMMUNICATION',
      controllerLegalEntityId: request.legal_entity_id,
      email: draft,
      payload: { customer_id: customer.id },
    },
    input.now,
  );
  return enqueued.blocked ? null : enqueued.id;
}
