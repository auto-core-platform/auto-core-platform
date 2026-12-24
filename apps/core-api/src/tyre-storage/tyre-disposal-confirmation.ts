import { randomUUID } from 'node:crypto';
import { UnprocessableEntityException } from '@nestjs/common';
import {
  NotificationChannel,
  NotificationEventType,
  NotificationRecipientKind,
  type Prisma,
} from '@prisma/client';
import {
  loadTenantDefaultLocale,
  resolveCustomerDocumentLanguage,
} from '../common/i18n/customer-document-language.js';
import { buildEmailGreeting } from '../customer/customer-salutation.js';
import { isPlainEmailAddress } from '../notifications/email/email-address.js';
import type { EnqueueNotificationInput } from '../notifications/notification-outbox.rows.js';
import { renderTyreDisposalConfirmationEmail } from '../notifications/templates/customer-email-templates.js';

export type DisposalConfirmationRequest = {
  tenantId: string;
  siteId: string;
  tyreSetId: string;
  consentDate: string;
  disposalFrom: string;
};

/** The confirmation of a verbal consent could not be sent, so the waiting period must not start. */
export function disposalConfirmationUnreachable(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'TYRE_DISPOSAL_CONFIRMATION_UNREACHABLE',
    message: 'The customer cannot be reached by e-mail; get written consent.',
  });
}

/** Noon UTC keeps a calendar day on the same day in the display time zone. */
const atNoon = (day: string) => new Date(`${day}T12:00:00.000Z`);

/** The outbox write that tells the customer what was noted and from when the set may be disposed of. */
export async function buildDisposalConfirmation(
  tx: Prisma.TransactionClient,
  request: DisposalConfirmationRequest,
): Promise<EnqueueNotificationInput> {
  const { tenantId, siteId, tyreSetId } = request;
  const set = await tx.tyreSet.findFirstOrThrow({
    where: { id: tyreSetId, tenant_id: tenantId, site_id: siteId },
    select: {
      label: true,
      number: true,
      customer: {
        select: {
          id: true,
          type: true,
          email: true,
          first_name: true,
          last_name: true,
          company_name: true,
          salutation: true,
          title: true,
          title_suffix: true,
          letter_salutation: true,
          preferred_language: true,
        },
      },
      site: { select: { legal_entity: true } },
    },
  });
  const recipientEmail = set.customer.email?.trim() ?? '';
  if (!isPlainEmailAddress(recipientEmail)) {
    throw disposalConfirmationUnreachable();
  }
  const seller = set.site.legal_entity;
  const documentLocale = resolveCustomerDocumentLanguage(
    set.customer,
    await loadTenantDefaultLocale(tx, tenantId),
  );
  return {
    tenantId,
    eventType: NotificationEventType.TYRE_DISPOSAL_CONFIRMATION,
    occurrenceId: randomUUID(),
    channel: NotificationChannel.EMAIL,
    recipientKind: NotificationRecipientKind.CUSTOMER,
    recipientKey: `customer:${set.customer.id}`,
    sourceEntityType: 'TyreSet',
    sourceEntityId: tyreSetId,
    consentPurpose: 'ORDER_COMMUNICATION',
    controllerLegalEntityId: seller.id,
    payload: { customer_id: set.customer.id, tyre_set_id: tyreSetId },
    email: renderTyreDisposalConfirmationEmail({
      recipientEmail,
      senderName: seller.name,
      documentLocale,
      greeting: buildEmailGreeting(set.customer, documentLocale),
      tyreSetLabel: `${set.label} (${set.number})`,
      consentOn: atNoon(request.consentDate),
      disposalFrom: atNoon(request.disposalFrom),
      contact: [seller.phone, seller.email].filter(Boolean).join(', ') || null,
    }),
  };
}
