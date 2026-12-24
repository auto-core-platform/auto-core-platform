import type { Socket } from 'socket.io';
import { resolveTrustProxySetting } from '../common/http/trusted-proxy.js';

/** AUT-2753: caps for the realtime handshake (per instance). */
export const DASHBOARD_MAX_SOCKETS_PER_USER = 10;
export const DASHBOARD_HANDSHAKES_PER_KEY = 60;
export const DASHBOARD_HANDSHAKE_WINDOW_MS = 60_000;

export const DASHBOARD_SOCKET_LIMIT_MESSAGE = 'Too many connections';

type TrustSetting = ReturnType<typeof resolveTrustProxySetting>;

let defaultTrust: TrustSetting | undefined;

/** Same trust rule as Express' `trust proxy` (hops and Firebase Hosting CIDRs), parsed once. */
function envTrustSetting(): TrustSetting {
  defaultTrust ??= resolveTrustProxySetting(
    process.env.TRUSTED_PROXY_HOPS,
    process.env.TRUSTED_PROXY_CIDRS,
  );
  return defaultTrust;
}

function isTrusted(trust: TrustSetting, address: string, hop: number): boolean {
  return typeof trust === 'number' ? hop < trust : trust(address, hop);
}

/**
 * Client IP like proxy-addr: walk from the socket peer through X-Forwarded-For (right to left) and stop at the
 * first address the trust setting does not trust.
 */
export function resolveHandshakeIp(
  socket: Pick<Socket, 'handshake'> & {
    request?: { socket?: { remoteAddress?: string } };
  },
  trust: TrustSetting = envTrustSetting(),
): string {
  const peer =
    socket.request?.socket?.remoteAddress ??
    socket.handshake.address ??
    'unknown';
  const forwarded = socket.handshake.headers?.['x-forwarded-for'];
  const raw = Array.isArray(forwarded) ? forwarded.join(',') : forwarded;
  const chain = [
    peer,
    ...(raw ?? '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
      .reverse(),
  ];
  let index = 0;
  while (index < chain.length - 1 && isTrusted(trust, chain[index], index)) {
    index += 1;
  }
  return chain[index];
}

export class DashboardSocketLimits {
  private readonly perUser = new Map<string, Set<string>>();
  private readonly handshakes = new Map<string, number[]>();

  constructor(
    private readonly maxPerUser = DASHBOARD_MAX_SOCKETS_PER_USER,
    private readonly maxHandshakesPerKey = DASHBOARD_HANDSHAKES_PER_KEY,
    private readonly windowMs = DASHBOARD_HANDSHAKE_WINDOW_MS,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * Counts one handshake attempt; false once the key exceeded its rate. The key is the user for a valid
   * token, else the client IP, so a dealership reconnecting at once does not share one bucket (AUT-4434).
   */
  allowHandshake(key: string): boolean {
    const now = this.now();
    const recent = (this.handshakes.get(key) ?? []).filter(
      (at) => now - at < this.windowMs,
    );
    if (recent.length >= this.maxHandshakesPerKey) {
      this.handshakes.set(key, recent);
      return false;
    }
    recent.push(now);
    this.handshakes.set(key, recent);
    if (this.handshakes.size > 10_000) {
      this.pruneHandshakes(now);
    }
    return true;
  }

  /** Registers the socket for its user; false (nothing registered) when the user is at the cap. */
  tryAcquire(userId: string, socketId: string): boolean {
    const sockets = this.perUser.get(userId) ?? new Set<string>();
    if (!sockets.has(socketId) && sockets.size >= this.maxPerUser) {
      return false;
    }
    sockets.add(socketId);
    this.perUser.set(userId, sockets);
    return true;
  }

  release(userId: string, socketId: string): void {
    const sockets = this.perUser.get(userId);
    if (!sockets) {
      return;
    }
    sockets.delete(socketId);
    if (sockets.size === 0) {
      this.perUser.delete(userId);
    }
  }

  private pruneHandshakes(now: number): void {
    for (const [ip, times] of this.handshakes) {
      if (times.every((at) => now - at >= this.windowMs)) {
        this.handshakes.delete(ip);
      }
    }
  }
}
