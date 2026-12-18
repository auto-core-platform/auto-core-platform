import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from '@jest/globals';
import { EventEmitter2, EventEmitterModule } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/sdk/types.js';
import { SESSION_ENDED_EVENT } from '../auth/scope-context/session-ended.event.js';
import { McpAuthorization } from './mcp.authorization.js';
import { McpCapabilityGateService } from './mcp-capability-gate.service.js';
import { McpSessionService } from './mcp-session.service.js';
import { McpSessionServiceWave2 } from './mcp-session.service.wave2.js';
import { McpToolHandlerService } from './mcp-tool-handler.service.js';
import { McpToolHandlerWave2Wrapper } from './mcp-tool-handler.wave2-wrapper.js';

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

describe.each([
  ['McpSessionService', McpSessionService, McpToolHandlerService],
  [
    'McpSessionServiceWave2',
    McpSessionServiceWave2,
    McpToolHandlerWave2Wrapper,
  ],
] as const)(
  '%s closes sessions on logout (AUT-2746)',
  (_name, Service, Handler) => {
    let http: Server | undefined;
    let service: McpSessionService | McpSessionServiceWave2 | undefined;

    afterEach(async () => {
      service?.onModuleDestroy();
      await new Promise((resolve) => (http ? http.close(resolve) : resolve(0)));
      http = undefined;
    });

    /** Real session service behind a plain HTTP server; the caller is named by the x-test-user header. */
    async function setup() {
      const moduleRef = await Test.createTestingModule({
        imports: [EventEmitterModule.forRoot()],
        providers: [
          Service,
          { provide: Handler, useValue: {} },
          {
            provide: McpCapabilityGateService,
            useValue: { hiddenToolNames: async () => new Set<string>() },
          },
          {
            provide: McpAuthorization,
            useValue: {
              forSession: () => async () => undefined,
              hiddenToolNames: async () => new Set<string>(),
            },
          },
        ],
      }).compile();
      await moduleRef.init();
      const svc = moduleRef.get<McpSessionService | McpSessionServiceWave2>(
        Service,
      );
      service = svc;
      http = createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          const [userId, tenantId] = String(req.headers['x-test-user']).split(
            '|',
          );
          const body: unknown = JSON.parse(Buffer.concat(chunks).toString());
          svc
            .handleHttpRequest(req, res, body, {
              userId,
              email: `${userId}@example.com`,
              tenantId,
              role: 'ADMIN',
            })
            .catch(() => res.end());
        });
      });
      await new Promise<void>((resolve) =>
        http?.listen(0, '127.0.0.1', resolve),
      );
      const url = `http://127.0.0.1:${(http?.address() as AddressInfo).port}`;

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
      return { events: moduleRef.get(EventEmitter2), open, pingStatus };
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
  },
);
