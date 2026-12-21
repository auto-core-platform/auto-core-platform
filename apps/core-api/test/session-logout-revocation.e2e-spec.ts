import { jest } from '@jest/globals';
import { HttpStatus, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/sdk/types.js';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { getFirebaseAdminAuth } from '../src/auth/firebase-admin.js';
import {
  FakeScopeContextIdpAdapter,
  SCOPE_CONTEXT_IDP_PORT,
} from '../src/auth/scope-context/scope-context-idp.port.js';
import {
  createGlobalValidationPipe,
  GlobalExceptionFilter,
} from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { stubFirebaseAdminAuthForCustomClaimsE2e } from './helpers/firebase-auth-e2e-mocks.js';
import { cleanupE2eTenantGraph, teardownTestApp } from './test-lifecycle.js';
import {
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';

const MCP_INITIALIZE = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: LATEST_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: 'aut-2746-e2e', version: '1.0.0' },
  },
};

describe('logout revokes the ID token everywhere (AUT-2746 e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let authService: AuthService;
  let baseUrl: string;
  let tenant: TestTenantResult;
  let previousMcpFlag: string | undefined;
  const openSockets: Socket[] = [];
  const authTime = 1_700_000_000;

  beforeAll(async () => {
    previousMcpFlag = process.env.MCP_SERVER_ENABLED;
    process.env.MCP_SERVER_ENABLED = 'true';
    stubFirebaseAdminAuthForCustomClaimsE2e();
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(SCOPE_CONTEXT_IDP_PORT)
      .useValue(new FakeScopeContextIdpAdapter())
      .compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    app.useGlobalFilters(new GlobalExceptionFilter());
    await app.init();
    await app.listen(0);
    baseUrl = (await app.getUrl()).replace('[::1]', '127.0.0.1');
    prisma = app.get(PrismaService);
    authService = app.get(AuthService);
  });

  beforeEach(async () => {
    tenant = await createTestTenant(prisma, 'logout-revoke');
    jest
      .spyOn(getFirebaseAdminAuth(), 'revokeRefreshTokens')
      .mockResolvedValue(undefined);
  });

  afterEach(async () => {
    while (openSockets.length > 0) {
      openSockets.pop()?.disconnect();
    }
    jest.restoreAllMocks();
    await cleanupE2eTenantGraph(prisma, tenant.tenantId);
  });

  afterAll(async () => {
    if (previousMcpFlag === undefined) delete process.env.MCP_SERVER_ENABLED;
    else process.env.MCP_SERVER_ENABLED = previousMcpFlag;
    await teardownTestApp(app, prisma);
  });

  function token(): string {
    return authService.createTestToken({
      sub: tenant.firebaseUid,
      email: tenant.email,
      tenantId: tenant.tenantId,
      role: 'ADMIN',
      auth_time: authTime,
    });
  }

  function logout(bearer: string) {
    return request(app.getHttpServer())
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${bearer}`);
  }

  function mcpInitialize(bearer: string) {
    return request(app.getHttpServer())
      .post('/api/mcp')
      .set('Authorization', `Bearer ${bearer}`)
      .set('Accept', 'application/json, text/event-stream')
      .send(MCP_INITIALIZE);
  }

  function connectSocket(bearer: string): Promise<Socket> {
    const socket = io(`${baseUrl}/dashboard-realtime`, {
      path: '/api/socket.io',
      transports: ['websocket'],
      reconnection: false,
      auth: { token: bearer },
    });
    openSockets.push(socket);
    return new Promise((resolve, reject) => {
      socket.once('connect', () => resolve(socket));
      socket.once('connect_error', reject);
    });
  }

  it('rejects the logged-out token on REST with 401', async () => {
    const bearer = token();
    await request(app.getHttpServer())
      .get('/api/customers')
      .set('Authorization', `Bearer ${bearer}`)
      .expect(HttpStatus.OK);

    await logout(bearer).expect(HttpStatus.NO_CONTENT);

    await request(app.getHttpServer())
      .get('/api/customers')
      .set('Authorization', `Bearer ${bearer}`)
      .expect(HttpStatus.UNAUTHORIZED);
  });

  it('still accepts a token of another sign-in of the same user', async () => {
    const loggedOut = token();
    const otherSignIn = authService.createTestToken({
      sub: tenant.firebaseUid,
      email: tenant.email,
      tenantId: tenant.tenantId,
      role: 'ADMIN',
      auth_time: authTime + 60,
    });
    await logout(loggedOut).expect(HttpStatus.NO_CONTENT);

    await request(app.getHttpServer())
      .get('/api/customers')
      .set('Authorization', `Bearer ${otherSignIn}`)
      .expect(HttpStatus.OK);
  });

  it('rejects MCP and a new socket with the logged-out token', async () => {
    const bearer = token();
    await mcpInitialize(bearer).expect(HttpStatus.OK);
    await logout(bearer).expect(HttpStatus.NO_CONTENT);

    await mcpInitialize(bearer).expect(HttpStatus.UNAUTHORIZED);
    await expect(connectSocket(bearer)).rejects.toThrow('Unauthorized');
  });

  it('disconnects the open sockets of the user on logout', async () => {
    const bearer = token();
    const socket = await connectSocket(bearer);
    const disconnected = new Promise<string>((resolve) => {
      socket.once('disconnect', resolve);
    });

    await logout(bearer).expect(HttpStatus.NO_CONTENT);

    await expect(disconnected).resolves.toBe('io server disconnect');
    expect(socket.connected).toBe(false);
  });
});
