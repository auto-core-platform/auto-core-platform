import { Logger } from '@nestjs/common';
import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { Redis } from 'ioredis';
import { REDACTED_SOURCE_LINE_FIELDS } from '../stock-transfer/stock-transfer-serializer.js';

export function resolveRedisUrl(
  redisUrl: string | undefined = process.env.REDIS_URL,
): string | undefined {
  const trimmed = redisUrl?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

export function describeRedisTarget(redisUrl: string): string {
  try {
    const { protocol, host } = new URL(redisUrl);
    return `${protocol}//${host}`;
  } catch {
    return '<ungültige REDIS_URL>';
  }
}

export const REDIS_CONNECT_TIMEOUT_MS = 10_000;

export async function connectRedisClients(
  connect: () => Promise<unknown>,
  timeoutMs = REDIS_CONNECT_TIMEOUT_MS,
): Promise<void> {
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      connect(),
      new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(() => {
          reject(new Error(`Redis connect timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timeoutHandle !== undefined) {
      clearTimeout(timeoutHandle);
    }
  }
}

export function getRootSocketServer(server: unknown): Server | undefined {
  if (!server || typeof server !== 'object') {
    return undefined;
  }
  const candidate = server as Record<string, unknown>;
  if (typeof candidate.adapter === 'function') {
    return candidate as unknown as Server;
  }
  if (
    candidate.server &&
    typeof candidate.server === 'object' &&
    typeof (candidate.server as Record<string, unknown>).adapter === 'function'
  ) {
    return candidate.server as Server;
  }
  return undefined;
}

export interface RedisAdapterClients {
  pubClient?: Redis;
  subClient?: Redis;
}

export async function setupRedisAdapter(
  server: Server,
  redisUrl: string,
  logger: Logger,
): Promise<RedisAdapterClients> {
  const pubClient = new Redis(redisUrl, {
    lazyConnect: true,
    connectTimeout: REDIS_CONNECT_TIMEOUT_MS,
  });
  const subClient = pubClient.duplicate();

  pubClient.on('error', (err) => {
    const message = err instanceof Error ? err.message : String(err);
    logger.error(
      `Redis pub client error: ${message}`,
      err instanceof Error ? err.stack : undefined,
    );
  });

  subClient.on('error', (err) => {
    const message = err instanceof Error ? err.message : String(err);
    logger.error(
      `Redis sub client error: ${message}`,
      err instanceof Error ? err.stack : undefined,
    );
  });

  try {
    await connectRedisClients(() =>
      Promise.all([pubClient.connect(), subClient.connect()]),
    );

    const rootServer = getRootSocketServer(server);
    if (!rootServer) {
      throw new Error(
        'Socket.IO root Server instance could not be resolved from gateway',
      );
    }

    rootServer.adapter(createAdapter(pubClient, subClient));
    logger.log(
      'Attached Redis adapter to Socket.IO for cross-instance fan-out.',
    );
    return { pubClient, subClient };
  } catch (err) {
    await pubClient.quit().catch(() => {});
    await subClient.quit().catch(() => {});
    const message = err instanceof Error ? err.message : String(err);
    logger.error(`Failed to initialize Socket.IO Redis adapter: ${message}`);
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        `CRITICAL: Failed to connect to Redis at ${describeRedisTarget(redisUrl)} in production: ${message}`,
        { cause: err },
      );
    }
    return {};
  }
}

export const SITE_ROOM_PREFIX = 'site_';

export interface SocketRoomReassignable {
  rooms: Set<string> | Iterable<string>;
  leave(room: string): void | Promise<void>;
  join(room: string): void | Promise<void>;
  data: Record<string, unknown>;
}

/**
 * A site-context change only moves the active site. The socket stays in the room of every site its user is
 * authorized for (AUT-2508): the gateway re-syncs those on a membership change.
 */
export function reassignSocketSiteRoom(
  socket: SocketRoomReassignable,
  newSiteId: string | null | undefined,
): void {
  if (newSiteId) {
    void socket.join(`${SITE_ROOM_PREFIX}${newSiteId}`);
  }
  socket.data.activeSiteId = newSiteId ?? null;
}

export interface ReassignUserSocketsInput {
  server: Server;
  userRoom: string;
  siteId: string | null | undefined;
  /** Only sockets of this tenant move: a socket of the same user in another tenant keeps its rooms (AUT-2752). */
  tenantId: string;
  logger: Logger;
  firebaseUid: string;
}

export async function reassignUserSocketsSiteRoom(
  input: ReassignUserSocketsInput,
): Promise<void> {
  try {
    const sockets = await input.server.in(input.userRoom).fetchSockets();
    for (const s of sockets) {
      const data = s.data as { tenantId?: string } | undefined;
      if (data?.tenantId !== input.tenantId) {
        continue;
      }
      reassignSocketSiteRoom(s, input.siteId);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    input.logger.warn(
      `Failed to move sockets of ${input.firebaseUid} between site rooms: ${message}`,
    );
  }
}

export function redactTransferForSockets(transfer: {
  lines?: Array<Record<string, unknown>>;
}): Record<string, unknown> {
  return {
    ...transfer,
    lines: (transfer.lines ?? []).map((line) => ({
      ...line,
      ...REDACTED_SOURCE_LINE_FIELDS,
    })),
  };
}

export async function closeRedisClients(
  clients?: RedisAdapterClients,
): Promise<void> {
  if (!clients) {
    return;
  }
  if (clients.pubClient) {
    await clients.pubClient.quit().catch(() => {});
  }
  if (clients.subClient) {
    await clients.subClient.quit().catch(() => {});
  }
}
