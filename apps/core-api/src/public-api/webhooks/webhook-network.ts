import { lookup } from 'node:dns/promises';
import { request } from 'node:https';

export const WEBHOOK_NETWORK = Symbol('WEBHOOK_NETWORK');

export type WebhookPostRequest = {
  /** Resolved and vetted IP the socket connects to (DNS pinning). */
  address: string;
  /** Original host name: used for SNI, certificate validation and the Host header. */
  hostname: string;
  path: string;
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
};

/** Seam to the network so the sender's policy is testable without real sockets. */
export type WebhookNetwork = {
  resolve(hostname: string): Promise<string[]>;
  post(req: WebhookPostRequest): Promise<{ status: number }>;
};

export const defaultWebhookNetwork: WebhookNetwork = {
  async resolve(hostname) {
    const records = await lookup(hostname, { all: true, verbatim: true });
    return records.map((record) => record.address);
  },

  post(req) {
    return new Promise((resolve, reject) => {
      const outgoing = request(
        {
          host: req.address,
          port: 443,
          method: 'POST',
          path: req.path,
          servername: req.hostname,
          headers: {
            ...req.headers,
            host: req.hostname,
            'content-length': String(Buffer.byteLength(req.body)),
          },
          timeout: req.timeoutMs,
          // No agent keep-alive pool: one pinned connection per delivery.
          agent: false,
        },
        (response) => {
          // The response body is never read: status only. Redirects are never followed.
          response.destroy();
          resolve({ status: response.statusCode ?? 0 });
        },
      );
      outgoing.on('timeout', () => {
        outgoing.destroy(new Error('WEBHOOK_TIMEOUT'));
      });
      outgoing.on('error', reject);
      outgoing.end(req.body);
    });
  },
};
