import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** AUT-3465: switching the default revenue group against the real database (a mock hides the Int id bug). */
describe('AUT-3465 default revenue group (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let other: TestTenantResult;
  let authHeader: string;

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'revenue-default');
    other = await createTestTenant(basePrisma, 'revenue-default-other');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    authHeader = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    await cleanupTestTenantGraph(basePrisma, other.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  const create = (name: string, isDefault: boolean) =>
    request(app.getHttpServer())
      .post('/api/finance/revenue-groups')
      .set('Authorization', authHeader)
      .send({
        name,
        tax_rate: 20,
        account_number: '4006',
        is_default: isDefault,
      });

  const patch = (id: number, body: object) =>
    request(app.getHttpServer())
      .patch(`/api/finance/revenue-groups/${id}`)
      .set('Authorization', authHeader)
      .send(body);

  const defaults = async () =>
    (
      await prisma.revenueGroup.findMany({
        where: { tenant_id: tenant.tenantId, is_default: true },
      })
    ).map((group) => group.name);

  it('creates a new default, switches it back and frees the old one for deactivation', async () => {
    const otherPrisma = createTenantAwarePrisma(basePrisma, other.tenantId);
    const foreign = await otherPrisma.revenueGroup.create({
      data: {
        tenant_id: other.tenantId,
        name: 'Fremd',
        tax_rate: 20,
        account_number: '4000',
        is_default: true,
      },
    });
    const first = await create('Teile alt', true).expect(201);
    const second = await create('Teile neu', true).expect(201);
    expect(await defaults()).toEqual(['Teile neu']);

    await patch(first.body.id, { is_default: true }).expect(200);
    expect(await defaults()).toEqual(['Teile alt']);
    await patch(second.body.id, { is_active: false }).expect(200);

    await patch(second.body.id, { is_default: true }).expect(409);
    await patch(first.body.id, { is_default: false }).expect(400);
    await patch(foreign.id, { is_default: true }).expect(404);
    expect(await defaults()).toEqual(['Teile alt']);
    const untouched = await otherPrisma.revenueGroup.findFirstOrThrow({
      where: { id: foreign.id, tenant_id: other.tenantId },
    });
    expect(untouched.is_default).toBe(true);

    const audit = await prisma.auditLog.findMany({
      where: {
        tenant_id: tenant.tenantId,
        entity_type: 'RevenueGroup',
        entity_id: String(first.body.id),
        action: 'UPDATE',
      },
    });
    expect(audit.length).toBeGreaterThan(0);
  });

  it('keeps exactly one default when two switches run in parallel', async () => {
    const a = await create('Parallel A', false).expect(201);
    const b = await create('Parallel B', false).expect(201);
    await Promise.all([
      patch(a.body.id, { is_default: true }).expect(200),
      patch(b.body.id, { is_default: true }).expect(200),
    ]);
    expect(await defaults()).toHaveLength(1);
  });

  it('answers 403 to a role without the update right', async () => {
    const group = await create('Rolle', false).expect(201);
    const bearer = await createMemberBearer(
      basePrisma,
      app.get(AuthService),
      tenant,
      'TECH',
    );
    await request(app.getHttpServer())
      .patch(`/api/finance/revenue-groups/${group.body.id}`)
      .set('Authorization', bearer)
      .send({ is_default: true })
      .expect(403);
  });
});
