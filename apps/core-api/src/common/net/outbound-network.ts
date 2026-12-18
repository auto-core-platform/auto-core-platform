import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { isIP } from 'node:net';

export const OUTBOUND_NETWORK = Symbol('OUTBOUND_NETWORK');
export const OUTBOUND_TIMEOUT_ERROR = 'OUTBOUND_TIMEOUT';

export type OutboundPostRequest = {
  /** Resolved and vetted IP the socket connects to (DNS pinning). */
  address: string;
  /** Original host name: used for SNI, certificate validation and the Host header. */
  hostname: string;
  port: number;
  path: string;
  headers: Record<string, string>;
  body: string;
  /** One hard deadline for the whole delivery (DNS, connect, TLS, response headers), not an idle timer. */
  signal: AbortSignal;
};

/** Seam to the network so the sender's policy is testable without real sockets. */
export type OutboundNetwork = {
  resolve(hostname: string, signal: AbortSignal): Promise<string[]>;
  post(req: OutboundPostRequest): Promise<{ status: number }>;
};

function timeoutError(): Error {
  return new Error(OUTBOUND_TIMEOUT_ERROR);
}

export const defaultOutboundNetwork: OutboundNetwork = {
  resolve(hostname, signal) {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(timeoutError());
        return;
      }
      signal.addEventListener('abort', () => reject(timeoutError()), {
        once: true,
      });
      lookup(hostname, { all: true, verbatim: true }).then(
        (records) => resolve(records.map((record) => record.address)),
        reject,
      );
    });
  },

  post(req) {
    return new Promise((resolve, reject) => {
      const outgoing = request(
        {
          host: req.address,
          port: req.port,
          method: 'POST',
          path: req.path,
          // SNI must be a host name, never an IP literal (DEP0123).
          ...(isIP(req.hostname) === 0 ? { servername: req.hostname } : {}),
          headers: {
            ...req.headers,
            host: req.hostname,
            'content-length': String(Buffer.byteLength(req.body)),
          },
          // No agent keep-alive pool: one pinned connection per delivery.
          agent: false,
        },
        (response) => {
          // The response body is never read: status only. Redirects are never followed.
          response.destroy();
          resolve({ status: response.statusCode ?? 0 });
        },
      );
      const abort = () => outgoing.destroy(timeoutError());
      if (req.signal.aborted) {
        abort();
      } else {
        req.signal.addEventListener('abort', abort, { once: true });
      }
      outgoing.on('error', reject);
      outgoing.end(req.body);
    });
  },
};
