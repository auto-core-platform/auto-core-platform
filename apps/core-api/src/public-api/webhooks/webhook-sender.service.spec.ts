import { describe, expect, it, vi } from 'vitest';
import { verifyWebhook } from './standard-webhooks.js';
import type {
  OutboundNetwork,
  OutboundPostRequest,
} from '../../common/net/outbound-network.js';
import {
  WEBHOOK_MAX_BODY_BYTES,
  WebhookSenderService,
} from './webhook-sender.service.js';
import { generateWebhookSecret } from './webhook-secret.js';

const NOW = new Date('2026-12-05T10:00:00.000Z');
const PUBLIC_IP = '93.184.216.34';
const BODY = '{"type":"webhook.test"}';
const secret = generateWebhookSecret();

function harness(
  addresses: string[] | Error,
  post: OutboundNetwork['post'] = () => Promise.resolve({ status: 204 }),
) {
  const network = {
    resolve: vi.fn(() =>
      addresses instanceof Error
        ? Promise.reject(addresses)
        : Promise.resolve(addresses),
    ),
    post: vi.fn(post),
  };
  return { network, sender: new WebhookSenderService(network) };
}

describe('WebhookSenderService', () => {
  it('delivers a signed request to the pinned, vetted IP', async () => {
    const { sender, network } = harness([PUBLIC_IP]);

    const result = await sender.send(
      'https://hooks.example.com/in?x=1',
      [secret],
      BODY,
      NOW,
    );

    expect(result).toEqual({ outcome: 'DELIVERED', statusCode: 204 });
    const sent = network.post.mock.calls[0][0];
    expect(sent.address).toBe(PUBLIC_IP);
    expect(sent.hostname).toBe('hooks.example.com');
    expect(sent.path).toBe('/in?x=1');
    expect(sent.port).toBe(443);
    expect(sent.signal.aborted).toBe(false);
    expect(verifyWebhook([secret], sent.headers, BODY, NOW)).toBe(true);
  });

  it.each([
    'http://127.0.0.1/',
    'http://example.com/',
    'https://169.254.169.254/',
    'https://[::1]/',
  ])('refuses %s without any network call', async (url) => {
    const { sender, network } = harness([PUBLIC_IP]);

    await expect(sender.send(url, [secret], BODY, NOW)).resolves.toEqual({
      outcome: 'BLOCKED_TARGET',
      statusCode: null,
    });
    expect(network.resolve).not.toHaveBeenCalled();
    expect(network.post).not.toHaveBeenCalled();
  });

  it.each([
    ['private', ['10.0.0.5']],
    ['metadata', ['169.254.169.254']],
    ['mixed public and loopback (DNS rebinding set)', [PUBLIC_IP, '127.0.0.1']],
    ['empty answer', []],
  ])(
    'refuses a host that resolves to %s and delivers nothing',
    async (_name, answer) => {
      const { sender, network } = harness(answer);

      const result = await sender.send(
        'https://evil.example.com/',
        [secret],
        BODY,
        NOW,
      );

      expect(result.outcome).toBe('BLOCKED_TARGET');
      expect(network.post).not.toHaveBeenCalled();
    },
  );

  it('does not follow a redirect to a private address', async () => {
    const { sender, network } = harness([PUBLIC_IP], () =>
      Promise.resolve({ status: 302 }),
    );

    const result = await sender.send(
      'https://example.com/',
      [secret],
      BODY,
      NOW,
    );

    expect(result).toEqual({
      outcome: 'REDIRECT_NOT_FOLLOWED',
      statusCode: 302,
    });
    expect(network.post).toHaveBeenCalledTimes(1);
    expect(network.resolve).toHaveBeenCalledTimes(1);
  });

  it('reports non-2xx answers, timeouts and network errors', async () => {
    await expect(
      harness([PUBLIC_IP], () => Promise.resolve({ status: 500 })).sender.send(
        'https://example.com/',
        [secret],
        BODY,
        NOW,
      ),
    ).resolves.toEqual({ outcome: 'HTTP_ERROR', statusCode: 500 });
    await expect(
      harness([PUBLIC_IP], () =>
        Promise.reject(new Error('OUTBOUND_TIMEOUT')),
      ).sender.send('https://example.com/', [secret], BODY, NOW),
    ).resolves.toEqual({ outcome: 'TIMEOUT', statusCode: null });
    await expect(
      harness([PUBLIC_IP], () =>
        Promise.reject(new Error('ECONNRESET')),
      ).sender.send('https://example.com/', [secret], BODY, NOW),
    ).resolves.toEqual({ outcome: 'NETWORK_ERROR', statusCode: null });
    await expect(
      harness(new Error('ENOTFOUND')).sender.send(
        'https://example.com/',
        [secret],
        BODY,
        NOW,
      ),
    ).resolves.toEqual({ outcome: 'NETWORK_ERROR', statusCode: null });
  });

  it('reports a resolve that runs into the deadline as TIMEOUT', async () => {
    const network = {
      resolve: vi.fn(() => Promise.reject(new Error('OUTBOUND_TIMEOUT'))),
      post: vi.fn(),
    };

    const result = await new WebhookSenderService(network).send(
      'https://example.com/',
      [secret],
      BODY,
      NOW,
    );

    expect(result).toEqual({ outcome: 'TIMEOUT', statusCode: null });
    expect(network.post).not.toHaveBeenCalled();
  });

  it('refuses a body over the size cap', async () => {
    const { sender, network } = harness([PUBLIC_IP]);

    const result = await sender.send(
      'https://example.com/',
      [secret],
      'x'.repeat(WEBHOOK_MAX_BODY_BYTES + 1),
      NOW,
    );

    expect(result.outcome).toBe('PAYLOAD_TOO_LARGE');
    expect(network.post).not.toHaveBeenCalled();
  });
});
