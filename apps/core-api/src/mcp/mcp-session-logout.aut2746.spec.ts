import { afterEach, describe, expect, it } from '@jest/globals';
import { EventEmitter2, EventEmitterModule } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/sdk/types.js';
import {
  SESSION_ENDED_EVENT,
  TENANT_ACCESS_REVOKED_EVENT,
} from '../auth/scope-context/session-ended.event.js';
import { createMcpServerWithWave2Reads } from './mcp-server.factory.wave2.js';
import {
  MCP_SESSION_STACK,
  McpSessionService,
  type McpSessionStack,
} from './mcp-session.service.js';
import {
  OPEN_MCP_ACCESS_PROVIDERS,
  serveMcpSessions,
} from './mcp-session.spec.support.js';

const INITIALIZE = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: LATEST_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: 'aut-2746-spec', version: '1.0.0' },
  },
};
const PING = { jsonrpc: '2.0', id: 2, method: 'ping' };

const HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
};

const TOOL_HANDLER = {
  executeTool: async () => undefined,
  recordInvalidWriteArguments: async () => undefined,
};
const STACK: McpSessionStack = {
  logContext: McpSessionService.name,
  toolHandler: TOOL_HANDLER,
  createServer: (context) =>
    createMcpServerWithWave2Reads(TOOL_HANDLER, context),
};

describe('McpSessionService closes sessions on logout (AUT-2746)', () => {
  let served: Awaited<ReturnType<typeof serveMcpSessions>> | undefined;
  let service: McpSessionService | undefined;

  afterEach(async () => {
    service?.onModuleDestroy();
    await served?.close();
    served = undefined;
  });

  async function setup() {
    const moduleRef = await Test.createTestingModule({
      imports: [EventEmitterModule.forRoot()],
      providers: [
        McpSessionService,
        { provide: MCP_SESSION_STACK, useValue: STACK },
        ...OPEN_MCP_ACCESS_PROVIDERS,
      ],
    }).compile();
    await moduleRef.init();
    const sessions = moduleRef.get(McpSessionService);
    service = sessions;
    served = await serveMcpSessions(sessions);
    const { url } = served;

    const open = async (caller: string): Promise<string> => {
      const response = await fetch(url, {
        method: 'POST',
        headers: { ...HEADERS, 'x-test-user': caller },
        body: JSON.stringify(INITIALIZE),
      });
      await response.text();
      const sessionId = response.headers.get('mcp-session-id');
      expect(sessionId).toEqual(expect.any(String));
      return sessionId as string;
    };
    const pingStatus = async (caller: string, sessionId: string) => {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          ...HEADERS,
          'x-test-user': caller,
          'mcp-session-id': sessionId,
        },
        body: JSON.stringify(PING),
      });
      await response.text();
      return response.status;
    };
    return { events: moduleRef.get(EventEmitter2), open, pingStatus, url };
  }

  it('closes only the sessions of the logged-out user in the ended tenants', async () => {
    const { events, open, pingStatus } = await setup();
    const ended = await open('u1|tenant-a');
    const otherTenant = await open('u1|tenant-b');
    const otherUser = await open('u2|tenant-a');
    expect(await pingStatus('u1|tenant-a', ended)).toBe(200);

    await events.emitAsync(SESSION_ENDED_EVENT, {
      userId: 'u1',
      tenantIds: ['tenant-a'],
    });

    expect(await pingStatus('u1|tenant-a', ended)).toBe(404);
    expect(await pingStatus('u1|tenant-b', otherTenant)).toBe(200);
    expect(await pingStatus('u2|tenant-a', otherUser)).toBe(200);
  });

  it('ignores events of other event names', async () => {
    const { events, open, pingStatus } = await setup();
    const sessionId = await open('u1|tenant-a');

    await events.emitAsync('auth.something-else', {
      userId: 'u1',
      tenantIds: ['tenant-a'],
    });

    expect(await pingStatus('u1|tenant-a', sessionId)).toBe(200);
  });

  it('closes every open session of the user in an ended tenant', async () => {
    const { events, open, pingStatus } = await setup();
    const first = await open('u1|tenant-a');
    const second = await open('u1|tenant-a');

    await events.emitAsync(SESSION_ENDED_EVENT, {
      userId: 'u1',
      tenantIds: ['tenant-a', 'tenant-c'],
    });

    expect(await pingStatus('u1|tenant-a', first)).toBe(404);
    expect(await pingStatus('u1|tenant-a', second)).toBe(404);
  });

  it('keeps the sessions when no tenant ended', async () => {
    const { events, open, pingStatus } = await setup();
    const sessionId = await open('u1|tenant-a');

    await events.emitAsync(SESSION_ENDED_EVENT, {
      userId: 'u1',
      tenantIds: [],
    });

    expect(await pingStatus('u1|tenant-a', sessionId)).toBe(200);
  });

  it('ends the event stream of a session before the app shuts down, and nothing else (AUT-4950)', async () => {
    const { open, pingStatus, url } = await setup();
    const sessionId = await open('u1|tenant-a');
    const stream = await fetch(url, {
      headers: {
        accept: 'text/event-stream',
        'x-test-user': 'u1|tenant-a',
        'mcp-session-id': sessionId,
      },
    });
    expect(stream.status).toBe(200);

    service?.beforeApplicationShutdown();

    await expect(stream.text()).resolves.toBe('');
    expect(await pingStatus('u1|tenant-a', sessionId)).toBe(200);
  });

  it('closes every tenant session for the user when allTenants is true (S28)', async () => {
    const { events, open, pingStatus } = await setup();
    const tenantA = await open('u1|tenant-a');
    const tenantB = await open('u1|tenant-b');
    const otherUser = await open('u2|tenant-a');

    await events.emitAsync(SESSION_ENDED_EVENT, {
      userId: 'u1',
      tenantIds: [],
      allTenants: true,
    });

    expect(await pingStatus('u1|tenant-a', tenantA)).toBe(404);
    expect(await pingStatus('u1|tenant-b', tenantB)).toBe(404);
    expect(await pingStatus('u2|tenant-a', otherUser)).toBe(200);
  });

  it('closes every open session of a deactivated tenant (S28)', async () => {
    const { events, open, pingStatus } = await setup();
    const first = await open('u1|tenant-a');
    const second = await open('u2|tenant-a');
    const otherTenant = await open('u1|tenant-b');

    await events.emitAsync(TENANT_ACCESS_REVOKED_EVENT, {
      tenantId: 'tenant-a',
    });

    expect(await pingStatus('u1|tenant-a', first)).toBe(404);
    expect(await pingStatus('u2|tenant-a', second)).toBe(404);
    expect(await pingStatus('u1|tenant-b', otherTenant)).toBe(200);
  });
});
