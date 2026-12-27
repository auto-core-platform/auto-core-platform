import type { Logger } from '@nestjs/common';
import { UnprocessableEntityException } from '@nestjs/common';
import { SideEffectGuard } from '../dry-run/side-effect-guard.js';
import type { EmailProviderResolver } from '../notifications/email/email-provider.resolver.js';
import { decideEmailDelivery } from '../notifications/notification-decision.js';
import { readNotificationDeliveryConfig } from '../notifications/notification-delivery.config.js';
import { PURCHASE_ORDER_SEND_ERROR_CODES as CODES } from './purchase-order-send.constants.js';

export interface PurchaseEmail {
  recipient: string;
  buyer: { name: string; email: string | null };
  subject: string;
  text: string;
  tag: string;
  attachment: { filename: string; content: Buffer };
  idempotencyKey: string;
  /** Error code of a message that did not leave; defaults to the purchase order's. */
  notDeliveredCode?: string;
}

/** One e-mail with a PDF to a supplier or customer; anything that keeps it from leaving is an error, never a silent success. */
export async function deliverPurchaseEmail(
  providers: EmailProviderResolver,
  logger: Logger,
  email: PurchaseEmail,
): Promise<void> {
  const notDelivered = (message: string) =>
    new UnprocessableEntityException({
      code: email.notDeliveredCode ?? CODES.PURCHASE_ORDER_EMAIL_NOT_DELIVERED,
      message,
    });
  const config = readNotificationDeliveryConfig();
  const decision = decideEmailDelivery({
    mode: config.mode,
    liveProvider: config.liveProvider,
    allowlist: config.allowlist,
    recipientEmail: email.recipient,
  });
  if (decision.action === 'suppress' || !config.fromAddress) {
    throw notDelivered('E-mail delivery is not enabled for this recipient.');
  }
  SideEffectGuard.assertAllowed('EMAIL');
  try {
    await providers.resolve(decision.provider).send(
      {
        to: email.recipient,
        from: { email: config.fromAddress, name: email.buyer.name },
        replyTo: email.buyer.email
          ? { email: email.buyer.email, name: email.buyer.name }
          : null,
        subject: email.subject,
        text: email.text,
        tags: [email.tag],
        attachments: [{ ...email.attachment, contentType: 'application/pdf' }],
      },
      { idempotencyKey: email.idempotencyKey },
    );
  } catch (error) {
    logger.warn(`Purchase e-mail failed: ${String(error)}`);
    throw notDelivered('The e-mail could not be delivered.');
  }
}
