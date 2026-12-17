import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const INVOICES = '/api/sales/invoices';

describe('Invoice list input errors (AUT-2538 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenant: TestTenantResult;
  let bearer: string;
  let scopeContext: string;

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'inv-list-input');
    bearer = `Bearer ${createTestAuthToken(app.get(AuthService), tenant, {
      auth_time: 1_700_000_000,
    })}`;
    const handshake = await request(app.getHttpServer())
      .post('/api/auth/scope-context')
      .set('Authorization', bearer)
      .expect(200);
    scopeContext = handshake.body.scopeContext as string;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(
      createTenantAwarePrisma(basePrisma, tenant.tenantId),
      tenant.tenantId,
    );
    await teardownTestApp(app, basePrisma);
  });

  const list = (query: Record<string, string>) =>
    request(app.getHttpServer())
      .get(INVOICES)
      .query(query)
      .set('Authorization', bearer)
      .set(SCOPE_CONTEXT_HEADER, scopeContext);

  it.each(['abc', '0', '-5', '101', '100000'])(
    'WHEN limit is %s THEN 400 LIST_LIMIT_INVALID, never a silent correction',
    async (limit) => {
      for (const mode of [{ pagination: 'cursor' }, {}] as Record<
        string,
        string
      >[]) {
        const response = await list({ ...mode, limit });
        expect(response.status).toBe(400);
        expect(response.body.code).toBe('LIST_LIMIT_INVALID');
      }
    },
  );

  it('WHEN cursor=garbage THEN 400 LIST_CURSOR_INVALID', async () => {
    const response = await list({ pagination: 'cursor', cursor: 'garbage' });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('LIST_CURSOR_INVALID');
  });

  it('WHEN limit is valid THEN 200', async () => {
    await list({ pagination: 'cursor', limit: '2' }).expect(200);
  });
});
