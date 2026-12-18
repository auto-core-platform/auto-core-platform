import { randomBytes } from 'node:crypto';
import { secretEnvelopeContext } from '../../common/crypto/secret-envelope.js';

/** Webhook secrets use the Standard Webhooks `whsec_` prefix followed by base64 key material. */
export const WEBHOOK_SECRET_PREFIX = 'whsec_';

/** AAD prefix of webhook envelopes. Must never change: existing envelopes are bound to it. */
const WEBHOOK_ENVELOPE_CONTEXT_PREFIX = 'webhook-endpoint';

/** A fresh signing secret: `whsec_` + base64 of 32 random bytes. */
export function generateWebhookSecret(): string {
  return `${WEBHOOK_SECRET_PREFIX}${randomBytes(32).toString('base64')}`;
}

export function webhookEnvelopeContext(
  tenantId: string,
  endpointId: string,
): string {
  return secretEnvelopeContext(
    WEBHOOK_ENVELOPE_CONTEXT_PREFIX,
    tenantId,
    endpointId,
  );
}
