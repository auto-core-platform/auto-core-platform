import { OnEvent } from '@nestjs/event-emitter';
import {
  SESSION_ENDED_EVENT,
  TENANT_ACCESS_REVOKED_EVENT,
  type SessionEndedEvent,
  type TenantAccessRevokedEvent,
} from '../auth/scope-context/session-ended.event.js';
import {
  Inject,
  Logger,
  Optional,
  forwardRef,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import type { AuthService } from '../auth/auth.service.js';
import { AUTH_SERVICE_TOKEN } from '../auth/auth.tokens.js';
import { Public } from '../common/decorators/public.decorator.js';
import { resolveCorsOrigins } from '../common/http/cors-origins.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import {
  DASHBOARD_SOCKET_LIMIT_MESSAGE,
  DashboardSocketLimits,
  resolveHandshakeIp,
} from './dashboard-socket-limits.js';
import { SiteContextService } from '../site/site-context.service.js';
import { SideEffectGuard } from '../dry-run/side-effect-guard.js';
import type { PermissionId } from '../permissions/permission-catalogue.js';
import {
  PermissionResolver,
  isRestrictedRealtimeAccess,
} from '../permissions/permission-resolver.js';
import {
  AUTH_CLAIMS_UPDATED_EVENT,
  AuthClaimsUpdatedPayload,
  DASHBOARD_ENTITY_UPDATED_EVENT,
  DashboardEntityUpdatedPayload,
  EmitStockTransferUpdatedInput,
  PERMISSION_GATED_ENTITY_TYPES,
  SITE_ACCESS_SCOPE_UPDATED_EVENT,
  SITE_CONTEXT_UPDATED_EVENT,
  SiteAccessScopeUpdatedPayload,
  SiteContextUpdatedPayload,
  STOCK_TRANSFER_UPDATED_EVENT,
  TENANT_WIDE_GATED_ENTITY_TYPES,
  type StockTransferUpdatedPayload,
} from './dashboard-events.types.js';
import {
  TENANT_ROOM_PREFIX,
  USER_ROOM_PREFIX,
  applySocketRooms,
  desiredSocketRooms,
  planEntityDelivery,
} from './dashboard-realtime-audience.js';
import {
  resolveRedisUrl,
  setupRedisAdapter,
  closeRedisClients,
  getRootSocketServer,
  reassignUserSocketsSiteRoom,
  redactTransferForSockets,
  SITE_ROOM_PREFIX,
  type RedisAdapterClients,
  type SocketRoomReassignable,
} from './dashboard-redis.adapter.js';
import { waitForRunningCronJobs } from '../scheduler/cron-job-advisory-lock.js';

export function extractBearerToken(token?: unknown): string | null {
  if (typeof token !== 'string') {
    return null;
  }
  const trimmed = token.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function formatAuthHeader(token: string): string {
  return token.startsWith('Bearer ') ? token : `Bearer ${token}`;
}

export async function authenticateSocketConnection(
  socket: Socket,
  authService: AuthService,
): Promise<{ tenantId?: string; userId?: string }> {
  const auth = socket.handshake.auth as Record<string, unknown> | undefined;
  const token = extractBearerToken(auth?.token);
  if (!token) {
    throw new Error('No token provided');
  }
  const authHeader = formatAuthHeader(token);
  const user = await authService.authenticateBearerToken(authHeader, {
    checkRevoked: true,
  });
  return { tenantId: user.tenantId, userId: user.userId };
}

/** The user for a correctly signed token (signature check only, no database), else the client IP. */
async function socketRateKey(
  socket: Socket,
  authService: AuthService,
): Promise<string> {
  const auth = socket.handshake.auth as Record<string, unknown> | undefined;
  const token = extractBearerToken(auth?.token);
  const subject = token
    ? await authService.verifiedTokenSubject(formatAuthHeader(token))
    : undefined;
  return subject ? `user:${subject}` : resolveHandshakeIp(socket);
}

export function createSocketAuthMiddleware(
  authService: AuthService,
  logger: Logger,
  /** Runs after authentication and before the client counts as connected, so it never misses an early event. */
  prepareSocket?: (socket: Socket) => Promise<void>,
  limits: DashboardSocketLimits = new DashboardSocketLimits(),
) {
  return (socket: Socket, next: (err?: Error) => void) => {
    let acquired: { userId: string; socketId: string } | undefined;
    const release = () => {
      if (acquired) {
        limits.release(acquired.userId, acquired.socketId);
        acquired = undefined;
      }
    };
    // The rate check runs before authentication: it is the only guard against token-checking floods.
    socketRateKey(socket, authService)
      .then((key) => {
        if (!limits.allowHandshake(key)) {
          throw new Error(DASHBOARD_SOCKET_LIMIT_MESSAGE);
        }
        return authenticateSocketConnection(socket, authService);
      })
      .then(async (user) => {
        const data = socket.data as { tenantId?: string; userId?: string };
        data.tenantId = user.tenantId;
        data.userId = user.userId;
        if (user.userId) {
          if (!limits.tryAcquire(user.userId, socket.id)) {
            throw new Error(DASHBOARD_SOCKET_LIMIT_MESSAGE);
          }
          acquired = { userId: user.userId, socketId: socket.id };
          socket.once('disconnect', release);
          // A socket dropped during the handshake never emits `disconnect`; the engine connection still closes.
          socket.conn.once('close', release);
          if (socket.conn.readyState === 'closed') {
            release();
          }
        }
        await prepareSocket?.(socket);
        next();
      })
      .catch((error: unknown) => {
        release();
        const message = error instanceof Error ? error.message : String(error);
        logger.debug(
          JSON.stringify({
            type: 'ws_auth_failed',
            socketId: socket.id,
            reason: message,
          }),
        );
        next(
          new Error(
            message === DASHBOARD_SOCKET_LIMIT_MESSAGE
              ? DASHBOARD_SOCKET_LIMIT_MESSAGE
              : 'Unauthorized',
          ),
        );
      });
  };
}

/** Subset of engine.io's `connection_error` event used for diagnostics. */
export interface EngineConnectionErrorEvent {
  code: number;
  message?: string;
  context?: { name?: string; [key: string]: unknown };
  req?: { url?: string; headers?: { upgrade?: string } };
}

/**
 * Structured description of a rejected engine.io handshake or upgrade. The
 * session id is reduced to a boolean so logs never carry it.
 */
export function describeEngineConnectionError(
  event: EngineConnectionErrorEvent,
) {
  const query = new URL(event.req?.url ?? '/', 'http://localhost').searchParams;
  return {
    type: 'ws_engine_connection_error',
    code: event.code,
    message: event.message ?? null,
    reason: event.context?.name ?? null,
    transport: query.get('transport'),
    hasSid: query.has('sid'),
    upgradeHeader: Boolean(event.req?.headers?.upgrade),
  };
}

export function attachEngineConnectionErrorLogging(
  server: Server,
  logger: Logger,
): void {
  // Nest passes a Namespace to afterInit when the gateway declares one. The
  // engine belongs to the root server that the Namespace references.
  const rootServer = getRootSocketServer(server);
  rootServer?.engine?.on(
    'connection_error',
    (event: EngineConnectionErrorEvent) => {
      logger.warn(JSON.stringify(describeEngineConnectionError(event)));
    },
  );
}

export function buildStockTransferPayload(
  input: EmitStockTransferUpdatedInput,
  includeSourceBin: boolean,
  redactedTransfer?: Record<string, unknown>,
  timestamp = new Date().toISOString(),
  viewerUserId?: string,
): StockTransferUpdatedPayload {
  const base = includeSourceBin
    ? input.transfer
    : (redactedTransfer ?? redactTransferForSockets(input.transfer));
  return {
    action: input.action,
    transfer: {
      ...base,
      requestedByMe: !!viewerUserId && base.requestedByUserId === viewerUserId,
    },
    timestamp,
  };
}

type SocketIdentity = { data: unknown };

/** Runs a site-context read as the socket's user: the handshake already verified the token. */
function runInSocketTenantContext<T>(
  client: SocketIdentity,
  read: () => Promise<T>,
): Promise<T> | null {
  const data = client.data as Record<string, string | undefined>;
  const tenantId = data.tenantId;
  const userId = data.userId;
  if (!tenantId || !userId) {
    return null;
  }

  return TenantContextStorage.run(() => {
    TenantContextStorage.setUser({
      userId,
      email: '',
      tenantId,
      role: 'member',
    });
    return read();
  });
}

function runAsSocketUser<T>(
  client: SocketIdentity,
  siteContext: SiteContextService | undefined,
  read: (siteContext: SiteContextService) => Promise<T>,
): Promise<T> | null {
  if (!siteContext) {
    return null;
  }
  return runInSocketTenantContext(client, () => read(siteContext));
}

export async function resolveSocketActiveSiteId(
  client: Socket,
  siteContext?: SiteContextService,
): Promise<string | null> {
  return (
    (await runAsSocketUser(client, siteContext, (site) =>
      site.resolveSiteId(),
    )) ?? null
  );
}

/** Every site the socket's user has an active membership in (ruling 12), not only the active one. */
export async function resolveSocketAuthorizedSiteIds(
  client: SocketIdentity,
  siteContext?: SiteContextService,
): Promise<string[]> {
  return (
    (await runAsSocketUser(client, siteContext, (site) =>
      site.listAuthorizedSiteIds(),
    )) ?? []
  );
}

const allowedOrigins = resolveCorsOrigins();

/** Sessions older than this are closed so the client reconnects with a fresh token; 0 turns it off. */
export const DEFAULT_MAX_CONNECTION_AGE_MS = 30 * 60 * 1000;

export function resolveMaxConnectionAgeMs(
  value = process.env.REALTIME_MAX_CONNECTION_AGE_MS,
): number {
  if (value === undefined || value.trim() === '') {
    return DEFAULT_MAX_CONNECTION_AGE_MS;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0
    ? Math.floor(parsed)
    : DEFAULT_MAX_CONNECTION_AGE_MS;
}

/** The age at which one session is closed: up to 10% shorter, so reconnects do not arrive in waves. */
export function jitterConnectionAgeMs(
  maxAgeMs: number,
  random: () => number = Math.random,
): number {
  return Math.round(maxAgeMs * (0.9 + 0.1 * random()));
}

export type EngineRequest = {
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
};

/**
 * Browsers send no CORS preflight for a WebSocket handshake, so the `cors` option does not stop a page on another
 * origin from opening one. A WebSocket handshake that carries an `Origin` must carry an allowed one. A request without
 * an `Origin` header is not a browser page; it still needs the token. Polling requests stay with the `cors` option.
 */
export function createWebSocketOriginCheck(origins: string[]) {
  const allowed = new Set(origins);
  return (
    req: EngineRequest,
    callback: (err: string | null | undefined, success: boolean) => void,
  ): void => {
    const transport = new URL(
      req.url ?? '/',
      'http://localhost',
    ).searchParams.get('transport');
    const origin = req.headers?.origin;
    if (transport !== 'websocket' || origin === undefined) {
      callback(null, true);
      return;
    }
    const value = Array.isArray(origin) ? origin[0] : origin;
    callback(null, allowed.has(value));
  };
}

/**
 * Explicit engine.io message buffer limit (defence in depth, AUT-1178). The web
 * client emits nothing beyond the handshake auth packet (a JWT, a few KB), so
 * 64 KB leaves ample headroom while capping unauthenticated polling bodies.
 */
export const DASHBOARD_MAX_HTTP_BUFFER_SIZE = 64 * 1024;

@Public()
@WebSocketGateway({
  namespace: '/dashboard-realtime',
  path: '/api/socket.io',
  maxHttpBufferSize: DASHBOARD_MAX_HTTP_BUFFER_SIZE,
  cors: {
    origin: allowedOrigins,
    credentials: true,
  },
  allowRequest: createWebSocketOriginCheck(allowedOrigins),
})
export class DashboardGateway
  implements
    OnGatewayConnection,
    OnGatewayDisconnect,
    OnGatewayInit,
    OnApplicationBootstrap,
    OnApplicationShutdown
{
  private readonly logger = new Logger(DashboardGateway.name);
  private readonly authService: AuthService;
  private readonly siteContext?: SiteContextService;
  private redisClients?: RedisAdapterClients;
  private redisAdapterReady: Promise<void> = Promise.resolve();
  private readonly ageTimers = new Map<string, NodeJS.Timeout>();

  @WebSocketServer()
  server!: Server;

  constructor(
    @Inject(AUTH_SERVICE_TOKEN)
    authService: AuthService,
    @Inject(forwardRef(() => PermissionResolver))
    private readonly permissions: PermissionResolver,
    @Optional()
    @Inject(forwardRef(() => SiteContextService))
    siteContext?: SiteContextService,
  ) {
    this.authService = authService;
    this.siteContext = siteContext;
  }

  private isGatewayReady(): boolean {
    return Boolean(this.server && this.authService && this.redisAdapterReady);
  }

  afterInit(server: Server, redisUrl = resolveRedisUrl()) {
    this.server = server;
    server.use(
      createSocketAuthMiddleware(
        this.authService,
        this.logger,
        async (socket) => {
          await this.joinRooms(socket);
        },
      ),
    );
    attachEngineConnectionErrorLogging(server, this.logger);
    if (this.siteContext) {
      this.logger.debug('SiteContextService initialized in DashboardGateway');
    }
    if (redisUrl) {
      this.redisAdapterReady = this.attachRedisAdapter(redisUrl);
    }
  }

  async onApplicationBootstrap() {
    await this.redisAdapterReady;
    if (this.authService && this.isGatewayReady()) {
      this.logger.debug('DashboardGateway ready after bootstrap');
    }
  }

  private async attachRedisAdapter(redisUrl: string): Promise<void> {
    this.redisClients = await setupRedisAdapter(
      this.server,
      redisUrl,
      this.logger,
    );
  }

  /**
   * Ruling 37: the validated active site, plus a room for every authorized site, TECH and HR (AUT-2508). It runs in
   * the handshake, so the socket is already in its rooms when the client sees `connect`.
   */
  private async joinRooms(client: Socket): Promise<string | null> {
    const data = client.data as Record<string, string | boolean | undefined>;
    try {
      const activeSiteId = await resolveSocketActiveSiteId(
        client,
        this.siteContext,
      );
      await this.syncSocketRooms(client, activeSiteId);
      if (activeSiteId) {
        data.activeSiteId = activeSiteId;
      }
      data.roomsReady = true;
      return activeSiteId;
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          type: 'ws_site_resolve_failed',
          socketId: client.id,
          tenantId: data.tenantId,
          userId: data.userId,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      throw error;
    }
  }

  async handleConnection(client: Socket) {
    if (!this.authService || !this.isGatewayReady()) {
      return;
    }
    const data = client.data as Record<string, string | boolean | undefined>;

    // The max-age timer must exist before any DB-backed step can fail or hang.
    this.scheduleSessionExpiry(client);

    let activeSiteId: string | null =
      typeof data.activeSiteId === 'string' ? data.activeSiteId : null;
    if (!data.roomsReady) {
      try {
        activeSiteId = await this.joinRooms(client);
      } catch {
        // Already logged by joinRooms; reconnect so the room sync runs again.
        client.disconnect(true);
        return;
      }
    }

    this.logger.debug(
      JSON.stringify({
        type: 'ws_connect',
        socketId: client.id,
        tenantId: data.tenantId,
        userId: data.userId,
        ...(activeSiteId ? { activeSiteId } : {}),
      }),
    );
  }

  /**
   * Puts a socket into exactly the rooms its user qualifies for now: tenant and user room, one room per authorized
   * site, the TECH rooms for TECH (or a member without a valid role, which fails closed) and the HR room for
   * holders of hr.attendance.read. The role and the sites are read fresh from the database.
   */
  private async syncSocketRooms(
    socket: SocketRoomReassignable & { data: unknown },
    activeSiteId: string | null,
    resolved?: {
      restricted: boolean;
      canReadHr: boolean;
      accounting: boolean;
      siteIds: string[];
    },
  ): Promise<void> {
    const data = socket.data as Record<string, string | undefined>;
    const tenantId = data.tenantId ?? '';
    const userId = data.userId ?? '';
    const access =
      resolved ?? (await this.resolveRoomAccess(socket, tenantId, userId));
    if (!access) {
      throw new Error('Inactive tenant membership');
    }
    const siteIds = new Set(access.siteIds);
    if (activeSiteId) {
      siteIds.add(activeSiteId);
    }
    await applySocketRooms(
      socket,
      desiredSocketRooms({
        tenantId,
        userId,
        restricted: access.restricted,
        canReadHr: access.canReadHr,
        accounting: access.accounting,
        siteIds: [...siteIds],
      }),
    );
  }

  private async resolveRoomAccess(
    socket: { data: unknown },
    tenantId: string,
    userId: string,
  ) {
    // The member read is tenant-scoped, so it runs in the socket's tenant context like the site reads.
    const access = await runInSocketTenantContext(socket, () =>
      this.permissions.resolveMemberAccess(tenantId, userId),
    );
    if (!access) {
      return null;
    }
    return {
      restricted: isRestrictedRealtimeAccess(access),
      canReadHr: access.permissions.has('hr.attendance.read'),
      // Office members without catalog and purchase-order read (the ACCOUNTING profile) are left out of those events.
      accounting:
        !isRestrictedRealtimeAccess(access) &&
        !access.permissions.has('catalog.read') &&
        !access.permissions.has('purchase.order.read'),
      siteIds: await resolveSocketAuthorizedSiteIds(socket, this.siteContext),
    };
  }

  /** AUT-2746: a logout closes the user's sockets in the tenants it ended; the client then fails the next handshake. */
  @OnEvent(SESSION_ENDED_EVENT)
  async disconnectEndedUser(event: SessionEndedEvent): Promise<void> {
    if (!this.server) {
      return;
    }
    try {
      const sockets = await this.server
        .in(`${USER_ROOM_PREFIX}${event.userId}`)
        .fetchSockets();
      for (const socket of sockets) {
        const { tenantId } = socket.data as { tenantId?: string };
        if (
          event.allTenants ||
          (tenantId && event.tenantIds.includes(tenantId))
        ) {
          socket.disconnect(true);
        }
      }
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          type: 'ws_logout_disconnect_failed',
          userId: event.userId,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  /** S28: disconnecting a deactivated tenant immediately drops every connected socket in its room. */
  @OnEvent(TENANT_ACCESS_REVOKED_EVENT)
  async disconnectTenantSockets(
    event: TenantAccessRevokedEvent,
  ): Promise<void> {
    if (!this.server) {
      return;
    }
    try {
      const sockets = await this.server
        .in(`${TENANT_ROOM_PREFIX}${event.tenantId}`)
        .fetchSockets();
      for (const socket of sockets) {
        socket.disconnect(true);
      }
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          type: 'ws_tenant_disconnect_failed',
          tenantId: event.tenantId,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  /** After a role or site-membership change: re-sync the rooms of every connected socket of that user. */
  private async resyncUserRooms(firebaseUid: string): Promise<void> {
    try {
      const sockets = await this.server
        .in(`${USER_ROOM_PREFIX}${firebaseUid}`)
        .fetchSockets();
      const byTenant = new Map<
        string,
        Awaited<ReturnType<DashboardGateway['resolveRoomAccess']>>
      >();
      for (const socket of sockets) {
        const data = socket.data as Record<string, string | undefined>;
        const tenantId = data.tenantId ?? '';
        let access: Awaited<ReturnType<DashboardGateway['resolveRoomAccess']>>;
        if (byTenant.has(tenantId)) {
          access = byTenant.get(tenantId) ?? null;
        } else {
          access = await this.resolveRoomAccess(socket, tenantId, firebaseUid);
          byTenant.set(tenantId, access);
        }
        if (!access) {
          socket.disconnect(true);
          continue;
        }
        await this.syncSocketRooms(socket, null, access);
      }
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          type: 'ws_room_resync_failed',
          userId: firebaseUid,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  /**
   * The token is only checked in the handshake, so a revoked or expired session would keep receiving events. Closing
   * the session after a maximum age makes the client reconnect, which runs the handshake (and the token check) again.
   */
  private scheduleSessionExpiry(client: Socket): void {
    const maxAgeMs = resolveMaxConnectionAgeMs();
    if (maxAgeMs <= 0) {
      return;
    }
    const timer = setTimeout(() => {
      this.ageTimers.delete(client.id);
      this.logger.debug(
        JSON.stringify({ type: 'ws_max_age_reached', socketId: client.id }),
      );
      client.disconnect(true);
    }, jitterConnectionAgeMs(maxAgeMs));
    timer.unref();
    this.ageTimers.set(client.id, timer);
  }

  private clearSessionExpiry(socketId: string): void {
    const timer = this.ageTimers.get(socketId);
    if (timer) {
      clearTimeout(timer);
      this.ageTimers.delete(socketId);
    }
  }

  handleDisconnect(client: Socket) {
    this.clearSessionExpiry(client.id);
    if (!this.authService || !this.isGatewayReady()) {
      return;
    }
    const data = (client.data ?? {}) as Record<string, string | undefined>;
    this.logger.debug(
      JSON.stringify({
        type: 'ws_disconnect',
        socketId: client.id,
        ...(data.tenantId ? { tenantId: data.tenantId } : {}),
        ...(data.userId ? { userId: data.userId } : {}),
      }),
    );
  }

  private ensureServer(
    event: string,
    extra?: Record<string, unknown>,
  ): boolean {
    if (!this.authService || !this.isGatewayReady()) {
      this.logger.debug(
        JSON.stringify({
          type: 'ws_emit_skipped',
          event,
          reason: 'No server connected',
          ...extra,
        }),
      );
      return false;
    }
    return true;
  }

  private emitToUser(
    firebaseUid: string,
    event: string,
    payload: unknown,
    extraLog?: Record<string, unknown>,
  ): boolean {
    if (!this.ensureServer(event)) {
      return false;
    }
    const room = `${USER_ROOM_PREFIX}${firebaseUid}`;
    this.server.to(room).emit(event, payload);
    this.logger.debug(
      JSON.stringify({
        type: 'ws_emit',
        event,
        room,
        ...extraLog,
      }),
    );
    return true;
  }

  emitEntityUpdated(
    tenantId: string,
    payload: DashboardEntityUpdatedPayload,
    techRecipients?: readonly string[],
  ): void {
    SideEffectGuard.assertAllowed('NOTIFICATION');
    if (
      !this.ensureServer(DASHBOARD_ENTITY_UPDATED_EVENT, {
        entityType: payload.type,
        action: payload.action,
      })
    ) {
      return;
    }
    const gatedPermission = PERMISSION_GATED_ENTITY_TYPES[payload.type];
    if (gatedPermission) {
      void this.emitPermissionGated(tenantId, payload, gatedPermission);
      return;
    }
    // The audience is decided here, for every emit: a TECH socket only ever gets an event through its own user room.
    for (const delivery of planEntityDelivery(
      tenantId,
      payload,
      techRecipients,
    )) {
      const target = this.server.to(delivery.rooms);
      (delivery.except ? target.except(delivery.except) : target).emit(
        DASHBOARD_ENTITY_UPDATED_EVENT,
        payload,
      );
      this.logger.debug(
        JSON.stringify({
          type: 'ws_emit',
          event: DASHBOARD_ENTITY_UPDATED_EVENT,
          room: delivery.rooms,
          ...(delivery.except ? { except: delivery.except } : {}),
          entityType: payload.type,
          action: payload.action,
          ...(payload.entityId ? { entityId: payload.entityId } : {}),
          ...(payload.siteId ? { siteId: payload.siteId } : {}),
        }),
      );
    }
  }

  /**
   * AUT-2530: delivers to the sockets of the site room only, one by one, and only to members who hold the
   * permission now (TECH does not). Without `entityId` and `siteId` nothing is sent: such an event would have to go
   * to the tenant room. The tenant-wide types (AUT-2985) use the tenant room with the same per-socket check.
   */
  private async emitPermissionGated(
    tenantId: string,
    payload: DashboardEntityUpdatedPayload,
    permission: PermissionId,
  ): Promise<void> {
    const { entityId, siteId } = payload;
    const tenantWide = TENANT_WIDE_GATED_ENTITY_TYPES.has(payload.type);
    if (!entityId || (!siteId && !tenantWide)) {
      this.logger.warn(
        JSON.stringify({
          type: 'ws_emit_dropped',
          reason: 'missing_entity_or_site',
          entityType: payload.type,
        }),
      );
      return;
    }
    const room = tenantWide
      ? `${TENANT_ROOM_PREFIX}${tenantId}`
      : `${SITE_ROOM_PREFIX}${siteId}`;
    try {
      const sockets = await this.server.in(room).fetchSockets();
      const recipients = sockets.flatMap((socket) => {
        const data = socket.data as { tenantId?: string; userId?: string };
        return data.tenantId === tenantId && data.userId
          ? [{ socket, userId: data.userId }]
          : [];
      });
      if (recipients.length === 0) {
        return;
      }
      const eligible = await this.permissions.resolveRecipients(
        tenantId,
        [...new Set(recipients.map(({ userId }) => userId))],
        permission,
      );
      for (const { socket, userId } of recipients) {
        if (eligible.has(userId)) {
          socket.emit(DASHBOARD_ENTITY_UPDATED_EVENT, payload);
        }
      }
      this.logger.debug(
        JSON.stringify({
          type: 'ws_emit',
          event: DASHBOARD_ENTITY_UPDATED_EVENT,
          room,
          entityType: payload.type,
          action: payload.action,
          entityId,
          siteId,
        }),
      );
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          type: 'ws_emit_failed',
          entityType: payload.type,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  emitClaimsUpdated(
    firebaseUid: string,
    payload: AuthClaimsUpdatedPayload,
  ): void {
    SideEffectGuard.assertAllowed('NOTIFICATION');
    if (!this.authService) {
      return;
    }
    this.emitToUser(firebaseUid, AUTH_CLAIMS_UPDATED_EVENT, payload, {
      claimReason: payload.reason,
    });
    // A role change moves the user's sockets in or out of the TECH and HR rooms.
    void this.resyncUserRooms(firebaseUid);
  }

  async emitSiteContextUpdated(
    firebaseUid: string,
    tenantId: string,
    payload: SiteContextUpdatedPayload,
  ): Promise<void> {
    SideEffectGuard.assertAllowed('NOTIFICATION');
    if (!this.ensureServer(SITE_CONTEXT_UPDATED_EVENT)) {
      return;
    }

    const room = `${USER_ROOM_PREFIX}${firebaseUid}`;
    await reassignUserSocketsSiteRoom({
      server: this.server,
      userRoom: room,
      siteId: payload.siteId,
      tenantId,
      logger: this.logger,
      firebaseUid,
    });

    this.emitToUser(firebaseUid, SITE_CONTEXT_UPDATED_EVENT, payload, {
      siteId: payload.siteId,
    });
  }

  emitSiteAccessScopeUpdated(
    firebaseUid: string,
    payload: SiteAccessScopeUpdatedPayload,
  ): void {
    SideEffectGuard.assertAllowed('NOTIFICATION');
    if (!this.authService) {
      return;
    }
    this.emitToUser(firebaseUid, SITE_ACCESS_SCOPE_UPDATED_EVENT, payload);
    // Joined and revoked site memberships change the site rooms.
    void this.resyncUserRooms(firebaseUid);
  }

  async emitStockTransferUpdated(
    tenantId: string,
    input: EmitStockTransferUpdatedInput,
  ): Promise<void> {
    SideEffectGuard.assertAllowed('NOTIFICATION');
    if (!this.ensureServer(STOCK_TRANSFER_UPDATED_EVENT)) {
      return;
    }

    if (input.recipients.length === 0) {
      return;
    }
    const byUser = new Map(
      input.recipients.map((recipient) => [recipient.firebaseUid, recipient]),
    );
    const sockets = await this.server
      .in([...byUser.keys()].map((uid) => `${USER_ROOM_PREFIX}${uid}`))
      .fetchSockets();
    const recipients = sockets.flatMap((socket) => {
      const data = socket.data as { tenantId?: string; userId?: string };
      return data.tenantId === tenantId &&
        data.userId &&
        byUser.has(data.userId)
        ? [{ socket, userId: data.userId, recipient: byUser.get(data.userId) }]
        : [];
    });
    if (recipients.length === 0) {
      return;
    }
    const eligible = await this.permissions.resolveRecipients(
      tenantId,
      [...new Set(recipients.map(({ userId }) => userId))],
      'stock.transfer.read',
    );
    const timestamp = new Date().toISOString();
    const redactedTransfer = redactTransferForSockets(input.transfer);
    for (const { socket, userId, recipient } of recipients) {
      if (eligible.has(userId) && recipient) {
        socket.emit(
          STOCK_TRANSFER_UPDATED_EVENT,
          buildStockTransferPayload(
            input,
            recipient.includeSourceBin,
            redactedTransfer,
            timestamp,
            recipient.userId,
          ),
        );
      }
    }

    this.logger.debug(
      JSON.stringify({
        type: 'ws_emit',
        event: STOCK_TRANSFER_UPDATED_EVENT,
        tenantId,
        action: input.action,
        recipients: input.recipients.length,
      }),
    );
  }

  /** Not `onModuleDestroy`: requests and cron jobs in progress still publish their events through Redis (AUT-4950). */
  async onApplicationShutdown() {
    if (this.authService && this.isGatewayReady()) {
      this.logger.debug('Destroying realtime gateway');
    }
    this.ageTimers.forEach((timer) => clearTimeout(timer));
    this.ageTimers.clear();
    await this.redisAdapterReady.catch(() => {});
    await waitForRunningCronJobs();
    await closeRedisClients(this.redisClients);
  }
}
