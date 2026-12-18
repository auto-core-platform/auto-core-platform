import type { Socket } from 'socket.io';
import { parseTrustedProxyHops } from '../common/http/trusted-proxy.js';

/** AUT-2753: caps for the realtime handshake (per instance). */
export const DASHBOARD_MAX_SOCKETS_PER_USER = 10;
export const DASHBOARD_HANDSHAKES_PER_IP = 60;
export const DASHBOARD_HANDSHAKE_WINDOW_MS = 60_000;

export const DASHBOARD_SOCKET_LIMIT_MESSAGE = 'Too many connections';

/** Client IP: the peer, or the entry the trusted proxy hops appended to X-Forwarded-For. */
export function resolveHandshakeIp(
  socket: Pick<Socket, 'handshake'>,
  trustedHops = parseTrustedProxyHops(process.env.TRUSTED_PROXY_HOPS),
): string {
  const forwarded = socket.handshake.headers?.['x-forwarded-for'];
  const raw = Array.isArray(forwarded) ? forwarded.join(',') : forwarded;
  if (raw && trustedHops > 0) {
    const parts = raw
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    const entry = parts[Math.max(0, parts.length - trustedHops)];
    if (entry) {
      return entry;
    }
  }
  return socket.handshake.address ?? 'unknown';
}

export class DashboardSocketLimits {
  private readonly perUser = new Map<string, Set<string>>();
  private readonly handshakes = new Map<string, number[]>();

  constructor(
    private readonly maxPerUser = DASHBOARD_MAX_SOCKETS_PER_USER,
    private readonly maxHandshakesPerIp = DASHBOARD_HANDSHAKES_PER_IP,
    private readonly windowMs = DASHBOARD_HANDSHAKE_WINDOW_MS,
    private readonly now: () => number = Date.now,
  ) {}

  /** Counts one handshake attempt; false once the IP exceeded its rate. */
  allowHandshake(ip: string): boolean {
    const now = this.now();
    const recent = (this.handshakes.get(ip) ?? []).filter(
      (at) => now - at < this.windowMs,
    );
    if (recent.length >= this.maxHandshakesPerIp) {
      this.handshakes.set(ip, recent);
      return false;
    }
    recent.push(now);
    this.handshakes.set(ip, recent);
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
