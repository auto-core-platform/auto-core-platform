import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

/** AUT-2584: with the production exception filter, numeric limits and field issues reach the client. */
describe('Error limits through the exception filter (AUT-2584 e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let token: string;

  const createBay = (body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post('/api/bays')
      .set({
        Authorization: `Bearer ${token}`,
        'x-tenant-id': tenant.tenantId,
      })
      .send(body);

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    prisma = app.get(PrismaService);
    tenant = await createTestTenant(prisma, 'aut2584-limits');
    token = createTestAuthToken(app.get(AuthService), tenant);
  });

  afterAll(async () => {
    try {
      if (tenant) await cleanupTestTenantGraph(prisma, tenant.tenantId);
    } finally {
      await teardownTestApp(app, prisma);
    }
  });

  it('a 61 character bay name answers 400 with max 60 and the field issue', async () => {
    const res = await createBay({ name: 'x'.repeat(61) }).expect(400);
    expect(res.body.code).toBe('MASTER_DATA_FIELD_TOO_LONG');
    expect(res.body.max).toBe('60');
    expect(res.body.params).toEqual({ max: '60' });
    expect(res.body.field_issues).toEqual([
      { field: 'name', code: 'MASTER_DATA_FIELD_TOO_LONG' },
    ]);
  });

  it('bay sort order 10000 answers 400 with min 0 and max 9999', async () => {
    const res = await createBay({ name: 'Sort limit bay', sortOrder: 10000 }).expect(
      400,
    );
    expect(res.body.code).toBe('VALUE_OUT_OF_RANGE');
    expect(res.body.params).toEqual({ min: '0', max: '9999' });
  });
});
