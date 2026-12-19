import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { signWebhook } from './standard-webhooks.js';
import {
  OUTBOUND_NETWORK,
  OUTBOUND_TIMEOUT_ERROR,
  type OutboundNetwork,
} from '../../common/net/outbound-network.js';
import {
  checkOutboundUrl,
  isBlockedOutboundAddress,
  OUTBOUND_HTTPS_PORT,
} from '../../common/net/outbound-target-policy.js';

export const WEBHOOK_TIMEOUT_MS = 10_000;
export const WEBHOOK_MAX_BODY_BYTES = 256 * 1024;

export const WEBHOOK_SEND_OUTCOMES = [
  'DELIVERED',
  'HTTP_ERROR',
  'REDIRECT_NOT_FOLLOWED',
  'BLOCKED_TARGET',
  'PAYLOAD_TOO_LARGE',
  'TIMEOUT',
  'NETWORK_ERROR',
] as const;
export type WebhookSendOutcome = (typeof WEBHOOK_SEND_OUTCOMES)[number];

export type WebhookSendResult = {
  outcome: WebhookSendOutcome;
  statusCode: number | null;
};

/**
 * SSRF-safe sender: HTTPS only, every resolved address must be public, the socket connects to the vetted IP
 * (pinned, so a second DNS answer cannot redirect it), redirects are never followed, 10 s timeout, body cap.
 */
@Injectable()
export class WebhookSenderService {
  constructor(
    @Inject(OUTBOUND_NETWORK) private readonly network: OutboundNetwork,
  ) {}

  async send(
    rawUrl: string,
    secrets: readonly string[],
    body: string,
    now: Date = new Date(),
    messageId: string = `msg_${randomUUID()}`,
  ): Promise<WebhookSendResult> {
    const target = checkOutboundUrl(rawUrl);
    if (!target.ok) {
      return failure('BLOCKED_TARGET');
    }
    if (Buffer.byteLength(body) > WEBHOOK_MAX_BODY_BYTES) {
      return failure('PAYLOAD_TOO_LARGE');
    }

    const signal = AbortSignal.timeout(WEBHOOK_TIMEOUT_MS);
    const address = await this.resolvePublicAddress(target.hostname, signal);
    if (typeof address !== 'string') {
      return address;
    }

    const signature = signWebhook(secrets, messageId, now, body);
    try {
      const { status } = await this.network.post({
        address,
        hostname: target.hostname,
        port: Number(OUTBOUND_HTTPS_PORT),
        path: `${target.url.pathname}${target.url.search}`,
        headers: {
          'content-type': 'application/json',
          'user-agent': 'auto-core-platform-webhooks/1',
          ...signature,
        },
        body,
        signal,
      });
      return classifyStatus(status);
    } catch (error) {
      return failure(errorOutcome(error));
    }
  }

  /** The vetted IP to pin, or the failure result. Every DNS answer must be public, not only the first. */
  private async resolvePublicAddress(
    hostname: string,
    signal: AbortSignal,
  ): Promise<string | WebhookSendResult> {
    let addresses: string[];
    try {
      addresses = await this.network.resolve(hostname, signal);
    } catch (error) {
      return failure(errorOutcome(error));
    }
    if (addresses.length === 0 || addresses.some(isBlockedOutboundAddress)) {
      return failure('BLOCKED_TARGET');
    }
    return addresses[0];
  }
}

function errorOutcome(error: unknown): WebhookSendOutcome {
  return error instanceof Error && error.message === OUTBOUND_TIMEOUT_ERROR
    ? 'TIMEOUT'
    : 'NETWORK_ERROR';
}

function classifyStatus(status: number): WebhookSendResult {
  if (status >= 200 && status < 300) {
    return { outcome: 'DELIVERED', statusCode: status };
  }
  const redirect = status >= 300 && status < 400;
  return {
    outcome: redirect ? 'REDIRECT_NOT_FOLLOWED' : 'HTTP_ERROR',
    statusCode: status,
  };
}

function failure(outcome: WebhookSendOutcome): WebhookSendResult {
  return { outcome, statusCode: null };
}
