import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import type { ClientRequest } from 'node:http';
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

export const OUTBOUND_RESPONSE_TOO_LARGE_ERROR = 'OUTBOUND_RESPONSE_TOO_LARGE';

/** Pinned, vetted request that returns the (size-capped) response body. Redirects are never followed. */
export type OutboundHttpRequest = Omit<OutboundPostRequest, 'body'> & {
  method: 'GET' | 'PUT' | 'POST';
  body?: string;
  /** Deadline for the TCP + TLS connect alone; `signal` stays the hard deadline for the whole exchange. */
  connectTimeoutMs: number;
  maxResponseBytes: number;
};

export type OutboundHttpNetwork = OutboundNetwork & {
  request(req: OutboundHttpRequest): Promise<{ status: number; body: Buffer }>;
};

function timeoutError(): Error {
  return new Error(OUTBOUND_TIMEOUT_ERROR);
}

/** Pinned connection to the vetted IP; SNI must be a host name, never an IP literal (DEP0123). */
function pinnedTarget(
  req: Pick<OutboundPostRequest, 'address' | 'hostname' | 'port' | 'path'>,
) {
  return {
    host: req.address,
    port: req.port,
    path: req.path,
    ...(isIP(req.hostname) === 0 ? { servername: req.hostname } : {}),
    // No agent keep-alive pool: one pinned connection per request.
    agent: false as const,
  };
}

/** One hard deadline: aborting the signal destroys the request with the timeout error. */
function bindDeadline(outgoing: ClientRequest, signal: AbortSignal): void {
  const abort = () => outgoing.destroy(timeoutError());
  if (signal.aborted) {
    abort();
  } else {
    signal.addEventListener('abort', abort, { once: true });
  }
}

export const defaultOutboundNetwork: OutboundHttpNetwork = {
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
          ...pinnedTarget(req),
          method: 'POST',
          headers: {
            ...req.headers,
            host: req.hostname,
            'content-length': String(Buffer.byteLength(req.body)),
          },
        },
        (response) => {
          // The response body is never read: status only. Redirects are never followed.
          response.destroy();
          resolve({ status: response.statusCode ?? 0 });
        },
      );
      bindDeadline(outgoing, req.signal);
      outgoing.on('error', reject);
      outgoing.end(req.body);
    });
  },

  request(req) {
    return new Promise((resolve, reject) => {
      const payload = req.body ?? '';
      const outgoing = request(
        {
          ...pinnedTarget(req),
          method: req.method,
          headers: {
            ...req.headers,
            host: req.hostname,
            ...(req.body === undefined
              ? {}
              : { 'content-length': String(Buffer.byteLength(payload)) }),
          },
        },
        (response) => {
          const chunks: Buffer[] = [];
          let received = 0;
          response.on('data', (chunk: Buffer) => {
            received += chunk.length;
            if (received > req.maxResponseBytes) {
              outgoing.destroy(new Error(OUTBOUND_RESPONSE_TOO_LARGE_ERROR));
              return;
            }
            chunks.push(chunk);
          });
          response.on('end', () =>
            resolve({
              status: response.statusCode ?? 0,
              body: Buffer.concat(chunks),
            }),
          );
          response.on('error', reject);
        },
      );
      const connectTimer = setTimeout(
        () => outgoing.destroy(timeoutError()),
        req.connectTimeoutMs,
      );
      outgoing.once('socket', (socket) =>
        socket.once('secureConnect', () => clearTimeout(connectTimer)),
      );
      outgoing.once('close', () => clearTimeout(connectTimer));
      bindDeadline(outgoing, req.signal);
      outgoing.on('error', reject);
      outgoing.end(req.body === undefined ? undefined : payload);
    });
  },
};
