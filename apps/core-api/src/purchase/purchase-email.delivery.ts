import { Logger, UnprocessableEntityException } from '@nestjs/common';
import { SideEffectGuard } from '../dry-run/side-effect-guard.js';
import { EmailProviderResolver } from '../notifications/email/email-provider.resolver.js';
import { decideEmailDelivery } from '../notifications/notification-decision.js';
import { readNotificationDeliveryConfig } from '../notifications/notification-delivery.config.js';
import { PURCHASE_ORDER_SEND_ERROR_CODES as CODES } from './purchase-order-send.constants.js';

const logger = new Logger('PurchaseEmailDelivery');

export interface PurchaseEmail {
  recipient: string;
  buyer: { name: string; email: string | null };
  subject: string;
  text: string;
  tag: string;
  idempotencyKey: string;
  attachment: { filename: string; content: Buffer };
}

/** Sends one e-mail with a PDF to a supplier; refuses when delivery is off or fails. */
export async function deliverPurchaseEmail(
  providers: EmailProviderResolver,
  email: PurchaseEmail,
): Promise<void> {
  const notDelivered = (message: string) =>
    new UnprocessableEntityException({
      code: CODES.PURCHASE_ORDER_EMAIL_NOT_DELIVERED,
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
        attachments: [
          {
            filename: email.attachment.filename,
            contentType: 'application/pdf',
            content: email.attachment.content,
          },
        ],
      },
      { idempotencyKey: email.idempotencyKey },
    );
  } catch (error) {
    logger.warn(`Supplier e-mail failed: ${String(error)}`);
    throw notDelivered('The e-mail could not be delivered.');
  }
}
