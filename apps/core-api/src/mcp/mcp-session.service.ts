import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import {
  SESSION_ENDED_EVENT,
  TENANT_ACCESS_REVOKED_EVENT,
  type SessionEndedEvent,
  type TenantAccessRevokedEvent,
} from '../auth/scope-context/session-ended.event.js';
import { McpAuthorization } from './mcp.authorization.js';
import { MCP_MAX_OPEN_SESSIONS } from './mcp.constants.js';
import type { McpServerSessionContext } from './mcp-server.factory.js';
import {
  formatMcpAgentId,
  resolveMcpClientNameFromInitializeBody,
} from './mcp-agent-id.util.js';
import type { McpToolHandlerService } from './mcp-tool-handler.service.js';
import { McpCapabilityGateService } from './mcp-capability-gate.service.js';
import { connectWithCapabilityFilter } from './mcp-capability-tool-filter.js';
import { assertMcpSessionQuota } from './mcp-session-quota.js';
import { respondMcpSessionNotFound } from './mcp-session.util.js';

const MCP_IDLE_SESSION_MS = 30 * 60 * 1000;
const MCP_SESSION_SWEEP_MS = 60_000;

export const MCP_SESSION_STACK = Symbol('MCP_SESSION_STACK');

/** What differs between the MCP stacks; `mcp-stack.providers.wave2.ts` selects one. */
export type McpSessionStack = {
  logContext: string;
  toolHandler: Pick<McpToolHandlerService, 'recordInvalidWriteArguments'>;
  createServer: (context: McpServerSessionContext) => McpServer;
};

type McpSessionRecord = {
  transport: StreamableHTTPServerTransport;
  context: McpServerSessionContext;
  ownerUserId: string;
  ownerTenantId: string;
  lastActiveMs: number;
};

@Injectable()
export class McpSessionService
  implements OnModuleInit, OnModuleDestroy, BeforeApplicationShutdown
{
  private readonly logger: Logger;
  private readonly sessions = new Map<string, McpSessionRecord>();
  private sweepTimer: ReturnType<typeof setInterval> | undefined;

  constructor(
    @Inject(MCP_SESSION_STACK) private readonly stack: McpSessionStack,
    private readonly capabilityGate: McpCapabilityGateService,
    private readonly authorization: McpAuthorization,
  ) {
    this.logger = new Logger(stack.logContext);
  }

  onModuleInit(): void {
    this.sweepTimer = setInterval(() => {
      this.purgeIdleSessions(MCP_IDLE_SESSION_MS);
    }, MCP_SESSION_SWEEP_MS);
    this.sweepTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = undefined;
    }
  }

  /**
   * The event stream of a session (GET) never ends by itself, and the HTTP server waits for it. Only this stream is
   * closed: a tool call in progress still gets its answer on its own request.
   */
  beforeApplicationShutdown(): void {
    for (const { transport } of this.sessions.values()) {
      transport.closeStandaloneSSEStream();
    }
  }

  async handleHttpRequest(
    req: IncomingMessage,
    res: ServerResponse,
    body: unknown,
    user: AuthenticatedUser,
  ): Promise<void> {
    const tenantId = user.tenantId;
    if (!tenantId) {
      respondMcpSessionNotFound(res);
      return;
    }

    const sessionIdHeader = req.headers['mcp-session-id'];
    const sessionId =
      typeof sessionIdHeader === 'string' ? sessionIdHeader : undefined;

    const session = sessionId ? this.sessions.get(sessionId) : undefined;

    if (session && !this.sessionOwnedByUser(session, user.userId, tenantId)) {
      respondMcpSessionNotFound(res);
      return;
    }

    if (!session && isInitializeRequest(body)) {
      if (this.sessions.size >= MCP_MAX_OPEN_SESSIONS) {
        throw new ServiceUnavailableException('Too many MCP sessions');
      }
      assertMcpSessionQuota(this.sessions.values(), user.userId, tenantId);

      const clientName =
        resolveMcpClientNameFromInitializeBody(body) ?? 'unknown';
      const context: McpServerSessionContext = {
        agentId: formatMcpAgentId(clientName),
        onBehalfOfUserId: user.userId,
        authorize: this.authorization.forSession(user.userId, tenantId),
      };

      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (newSessionId) => {
          this.sessions.set(newSessionId, {
            transport,
            context,
            ownerUserId: user.userId,
            ownerTenantId: tenantId,
            lastActiveMs: Date.now(),
          });
        },
      });

      transport.onclose = () => {
        const sid = transport.sessionId;
        if (sid) {
          this.sessions.delete(sid);
        }
      };

      const server = this.stack.createServer(context);
      await connectWithCapabilityFilter(
        server,
        transport,
        this.capabilityGate,
        () => this.authorization.hiddenToolNames(user.userId, tenantId),
      );
      await transport.handleRequest(req, res, body);
      return;
    }

    if (!session) {
      if (!res.headersSent) {
        res.statusCode = sessionId ? 404 : 400;
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            error: {
              code: sessionId ? -32001 : -32000,
              message: sessionId
                ? 'Session not found'
                : 'Bad Request: initialize the MCP session first',
            },
            id: null,
          }),
        );
      }
      return;
    }

    session.lastActiveMs = Date.now();
    await this.recordInvalidWriteArguments(body, session.context);
    await session.transport.handleRequest(req, res, body);
  }

  /** AUT-2746: a logout closes the user's open MCP sessions in the tenants it ended. */
  @OnEvent(SESSION_ENDED_EVENT)
  closeSessionsOfEndedUser(event: SessionEndedEvent): void {
    for (const [id, record] of this.sessions.entries()) {
      if (
        record.ownerUserId === event.userId &&
        (event.allTenants || event.tenantIds.includes(record.ownerTenantId))
      ) {
        this.sessions.delete(id);
        record.transport.close().catch((error) => {
          this.logger.warn(`Failed to close MCP session ${id}: ${error}`);
        });
      }
    }
  }

  /** S28: deactivating a tenant closes every open MCP session belonging to that tenant. */
  @OnEvent(TENANT_ACCESS_REVOKED_EVENT)
  closeSessionsOfRevokedTenant(event: TenantAccessRevokedEvent): void {
    for (const [id, record] of this.sessions.entries()) {
      if (record.ownerTenantId === event.tenantId) {
        this.sessions.delete(id);
        record.transport.close().catch((error) => {
          this.logger.warn(`Failed to close MCP session ${id}: ${error}`);
        });
      }
    }
  }

  purgeIdleSessions(maxIdleMs: number): void {
    const cutoff = Date.now() - maxIdleMs;
    for (const [id, record] of this.sessions.entries()) {
      if (record.lastActiveMs < cutoff) {
        record.transport.close().catch((error) => {
          this.logger.warn(`Failed to close idle MCP session ${id}: ${error}`);
        });
        this.sessions.delete(id);
      }
    }
  }

  private sessionOwnedByUser(
    session: McpSessionRecord,
    userId: string,
    tenantId: string,
  ): boolean {
    return session.ownerUserId === userId && session.ownerTenantId === tenantId;
  }

  private async recordInvalidWriteArguments(
    body: unknown,
    context: McpServerSessionContext,
  ): Promise<void> {
    const requests = Array.isArray(body) ? body : [body];
    const invalidWriteArgumentChecks = requests.flatMap((requestBody) => {
      if (!isRecord(requestBody) || requestBody.method !== 'tools/call') {
        return [];
      }
      const params = requestBody.params;
      if (!isRecord(params) || typeof params.name !== 'string') {
        return [];
      }
      return [
        this.stack.toolHandler.recordInvalidWriteArguments(
          params.name,
          params.arguments,
          context,
        ),
      ];
    });
    await Promise.all(invalidWriteArgumentChecks);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
