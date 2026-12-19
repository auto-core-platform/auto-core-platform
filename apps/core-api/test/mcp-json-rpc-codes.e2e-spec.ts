import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { configureCoreHttpApp } from '../src/common/http/configure-core-http-app.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  closeMcpHttpClient,
  connectMcpHttpClient,
  mcpHttpUrl,
} from './mcp-e2e-client.aut605.js';
import {
  cleanupTestTenantGraph,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

/**
 * AUT-2621 anti-criterion: the JSON-RPC codes of the MCP SDK stay as they are. The app is wired like production
 * (`configureCoreHttpApp`, so the JSON content-type guard runs before the MCP route).
 */
describe('MCP JSON-RPC codes behind the content-type guard (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let authHeader: string;
  let previousMcpFlag: string | undefined;

  beforeAll(async () => {
    previousMcpFlag = process.env.MCP_SERVER_ENABLED;
    process.env.MCP_SERVER_ENABLED = 'true';
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureCoreHttpApp(app, { nodeEnv: 'test' });
    await app.listen(0);

    prisma = app.get(PrismaService);
    const tenant = await createTestTenant(prisma, 'mcp-rpc-codes');
    tenantId = tenant.tenantId;
    authHeader = `Bearer ${createTestAuthToken(app.get(AuthService), tenant, { role: 'ADMIN' })}`;
  });

  afterAll(async () => {
    if (previousMcpFlag === undefined) {
      delete process.env.MCP_SERVER_ENABLED;
    } else {
      process.env.MCP_SERVER_ENABLED = previousMcpFlag;
    }
    await cleanupTestTenantGraph(prisma, tenantId);
    await teardownTestApp(app, prisma);
  });

  async function post(
    sessionId: string,
    contentType: string,
    body: string,
  ): Promise<{ status: number; json: unknown }> {
    const response = await fetch(mcpHttpUrl(app), {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': contentType,
        Accept: 'application/json, text/event-stream',
        'mcp-session-id': sessionId,
      },
      body,
    });
    const text = await response.text();
    return {
      status: response.status,
      json: text.length > 0 ? JSON.parse(text) : null,
    };
  }

  it('keeps the SDK codes: -32700 for an invalid message, SDK 415 envelope for non-JSON, 202 for an empty batch', async () => {
    const { transport } = await connectMcpHttpClient(
      app,
      authHeader,
      'e2e-rpc-codes',
    );
    const sessionId = transport.sessionId!;
    try {
      const invalid = await post(
        sessionId,
        'application/json',
        '{"not":"json-rpc"}',
      );
      expect(invalid.status).toBe(400);
      expect(invalid.json).toMatchObject({ error: { code: -32700 } });

      const plain = await post(sessionId, 'text/plain', '{"a":1}');
      expect(plain.status).toBe(415);
      expect(plain.json).toMatchObject({
        jsonrpc: '2.0',
        error: { code: -32000 },
      });
      expect(plain.json).not.toHaveProperty('code');

      const emptyBatch = await post(sessionId, 'application/json', '[]');
      expect(emptyBatch.status).toBe(202);
    } finally {
      await closeMcpHttpClient(transport);
    }
  });
});
