import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

const BAYS = '/api/bays';

/** AUT-2139: BayController enforces the operation table (bay.read|create|update|delete). */
describe('Bay permissions (AUT-2139 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let bayId: string;
  let owner: string;
  const denied = {} as Record<'ACCOUNTING' | 'TECH', string>;

  const call = (
    method: 'get' | 'post' | 'patch' | 'delete',
    url: string,
    auth: string,
    payload?: Record<string, unknown>,
  ) => {
    const req = request(app.getHttpServer())
      [method](url)
      .set('Authorization', auth);
    return payload ? req.send(payload) : req;
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    basePrisma = app.get(PrismaService);
    const authService = app.get(AuthService);
    tenant = await createTestTenant(basePrisma, 'aut2139');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    owner = `Bearer ${createTestAuthToken(authService, tenant)}`;
    for (const role of ['ACCOUNTING', 'TECH'] as TenantMemberRole[]) {
      denied[role as 'ACCOUNTING' | 'TECH'] = await createMemberBearer(
        basePrisma,
        authService,
        tenant,
        role,
      );
    }
    const created = await call('post', BAYS, owner, {
      name: 'Perm Bay',
      sortOrder: 1,
      isActive: true,
    }).expect(201);
    bayId = created.body.id as string;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app);
  });

  it('allows OWNER to read, update and delete bays', async () => {
    await call('get', BAYS, owner).expect(200);
    await call('get', `${BAYS}/${bayId}`, owner).expect(200);
    await call('patch', `${BAYS}/${bayId}`, owner, {
      isActive: false,
    }).expect(200);
    await call('delete', `${BAYS}/${bayId}`, owner).expect(200);
  });

  type Method = 'get' | 'post' | 'patch' | 'delete';
  const cases: Array<[string, Method, () => string, boolean]> = [
    ['list', 'get', () => BAYS, false],
    ['detail', 'get', () => `${BAYS}/${bayId}`, false],
    ['create', 'post', () => BAYS, true],
    ['update', 'patch', () => `${BAYS}/${bayId}`, true],
    ['delete', 'delete', () => `${BAYS}/${bayId}`, false],
  ];

  describe.each(['ACCOUNTING', 'TECH'] as const)('%s', (role) => {
    it.each(cases)(
      'gets 403 on %s',
      async (
        _label: string,
        method: Method,
        url: () => string,
        withBody: boolean,
      ) => {
        const res = await call(
          method,
          url(),
          denied[role],
          withBody ? { name: 'Denied', isActive: false } : undefined,
        );
        expect(res.status).toBe(403);
      },
    );
  });
});
