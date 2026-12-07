import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  createMemberBearer,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

type Method = 'get' | 'post' | 'patch' | 'delete';

const ID = '00000000-0000-4000-8000-000000000001';
const VERSION_ID = '00000000-0000-4000-8000-000000000002';

/** AUT-2140: LaborController and LaborPackageController enforce the operation table. */
const WRITES: Array<[string, Method, string, Record<string, unknown>]> = [
  ['create operation', 'post', '/api/labor/operations', {}],
  ['update operation', 'patch', `/api/labor/operations/${ID}`, {}],
  ['delete operation', 'delete', `/api/labor/operations/${ID}`, {}],
  ['create category', 'post', '/api/labor/categories', {}],
  ['update category', 'patch', `/api/labor/categories/${ID}`, {}],
  ['delete category', 'delete', `/api/labor/categories/${ID}`, {}],
  ['create price group', 'post', '/api/labor/price-groups', {}],
  ['update price group', 'patch', `/api/labor/price-groups/${ID}`, {}],
  ['create package', 'post', '/api/labor/packages', {}],
  ['update package', 'patch', `/api/labor/packages/${ID}`, {}],
  ['add package version', 'post', `/api/labor/packages/${ID}/versions`, {}],
  [
    'update package version',
    'patch',
    `/api/labor/packages/${ID}/versions/${VERSION_ID}`,
    {},
  ],
];

const READS: Array<[string, string]> = [
  ['search', '/api/labor/search?q=brake'],
  ['list operations', '/api/labor/operations'],
  ['get operation', `/api/labor/operations/${ID}`],
  ['resolved operation', `/api/labor/operations/${ID}/resolved`],
  ['list categories', '/api/labor/categories'],
  ['list price groups', '/api/labor/price-groups'],
  ['list packages', '/api/labor/packages'],
  ['applicable packages', '/api/labor/packages/applicable'],
  ['get package', `/api/labor/packages/${ID}`],
];

describe('Labor permissions (AUT-2140 e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let ownerBearer: string;
  const denied = {} as Record<'ACCOUNTING' | 'TECH', string>;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get<PrismaService>(PrismaService);
    tenant = await createTestTenant(prisma);
    const auth = app.get(AuthService);
    ownerBearer = `Bearer ${createTestAuthToken(auth, tenant)}`;
    denied.ACCOUNTING = await createMemberBearer(
      prisma,
      auth,
      tenant,
      'ACCOUNTING',
    );
    denied.TECH = await createMemberBearer(prisma, auth, tenant, 'TECH');
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  const call = (method: Method, url: string, bearer: string, body?: object) => {
    const req = request(app.getHttpServer())[method](url).set(
      'Authorization',
      bearer,
    );
    return body ? req.send(body) : req;
  };

  for (const role of ['ACCOUNTING', 'TECH'] as const) {
    describe(`${role} without labor.* permission`, () => {
      it.each(WRITES)('answers 403 on %s', async (_n, method, url, body) => {
        await call(method, url, denied[role], body).expect(403);
      });

      it.each(READS)('answers 403 on read %s', async (_n, url) => {
        await call('get', url, denied[role]).expect(403);
      });
    });
  }

  it('keeps reads and writes open for the OWNER', async () => {
    await call('get', '/api/labor/categories', ownerBearer).expect(200);
    await call('get', '/api/labor/packages', ownerBearer).expect(200);
    await call('post', '/api/labor/categories', ownerBearer, {
      code: `SYN-${Date.now()}`,
      name: 'Synthetic category',
    }).expect(201);
  });
});
