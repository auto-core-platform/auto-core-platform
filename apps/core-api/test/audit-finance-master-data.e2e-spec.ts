import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

type AuditRow = {
  entityType: string;
  entityId: string;
  action: string;
  entityLabel: string | null;
  diff: Record<string, { before: unknown; after: unknown }> | null;
  after: Record<string, unknown> | null;
  before: Record<string, unknown> | null;
};

describe('AUT-3498 finance master data in the audit log (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let other: TestTenantResult;
  let authHeader: string;
  let entity: { id: string; name: string };

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'aut3498');
    other = await createTestTenant(basePrisma, 'aut3498-other');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    authHeader = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
    entity = await prisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
      select: { id: true, name: true },
    });
  });

  afterAll(async () => {
    for (const { tenantId } of [tenant, other]) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  const call = (method: 'get' | 'post' | 'patch' | 'delete', path: string) =>
    request(app.getHttpServer())
      [method](`/api${path}`)
      .set('Authorization', authHeader);

  const entries = async (entityType: string): Promise<AuditRow[]> => {
    const response = await call(
      'get',
      `/audit-logs?entityType=${entityType}&limit=100`,
    ).expect(200);
    return (response.body as { data: AuditRow[] }).data;
  };

  it('margin rule create, change and delete write one entry each with the name', async () => {
    const created = await call('post', '/margin-rules')
      .send({ name: 'Reifen Aufschlag', markup_percent: 20, priority: 7 })
      .expect(201);
    const id = (created.body as { id: string }).id;
    expect(await entries('MarginRule')).toHaveLength(1);

    await call('patch', `/margin-rules/${id}`)
      .send({ markup_percent: 25 })
      .expect(200);
    expect(await entries('MarginRule')).toHaveLength(2);

    await call('delete', `/margin-rules/${id}`).expect(200);
    const rows = await entries('MarginRule');
    expect(rows.map((row) => row.action).sort()).toEqual([
      'CREATE',
      'DELETE',
      'UPDATE',
    ]);
    for (const row of rows) {
      expect(row.entityLabel).toBe('Reifen Aufschlag');
    }
    const update = rows.find((row) => row.action === 'UPDATE');
    expect(Number(update?.diff?.markup_percent.before)).toBe(20);
    expect(Number(update?.diff?.markup_percent.after)).toBe(25);
  });

  it('a new revenue group and a new labor category write one entry each', async () => {
    await call('post', '/finance/revenue-groups')
      .send({ name: 'Reifen', tax_rate: 20, account_number: '4005' })
      .expect(201);
    await call('post', '/labor/categories')
      .send({ name: 'Karosserie AUT-3498' })
      .expect(201);

    const groups = await entries('RevenueGroup');
    const created = groups.filter((row) => row.action === 'CREATE');
    expect(created).toHaveLength(1);
    expect(created[0].entityLabel).toBe('Reifen');
    expect(created[0].after).toMatchObject({ account_number: '4005' });

    const categories = await entries('LaborCategory');
    expect(categories).toHaveLength(1);
    expect(categories[0]).toMatchObject({
      action: 'CREATE',
      entityLabel: 'Karosserie AUT-3498',
    });
  });

  it('an accounting profile change writes one entry with the legal entity, old and new accounts', async () => {
    const url = `/legal-entities/${entity.id}/accounting-profile`;
    const initial = await call('get', url).expect(200);
    // Creating the default profile on first read is no history.
    expect(await entries('LegalEntityAccountingProfile')).toHaveLength(0);

    const rule = (revenueAccount: string) => ({
      sourceCategoryKey: 'manual_line',
      sourceCategoryLabel: 'Reifen',
      taxMode: 'STANDARD',
      taxRate: '20',
      revenueAccount,
      taxTreatment: 'automatic',
    });
    const first = await call('patch', url)
      .send({
        expectedVersion: (initial.body as { version: number }).version,
        mappingRules: [rule('4005')],
      })
      .expect(200);
    await call('patch', url)
      .send({
        expectedVersion: (first.body as { version: number }).version,
        mappingRules: [rule('4006')],
      })
      .expect(200);

    const rows = await entries('LegalEntityAccountingProfile');
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.entityLabel === entity.name)).toBe(true);
    expect(rows[0].diff?.mapping_rules).toMatchObject({
      before: [{ revenueAccount: '4005' }],
      after: [{ revenueAccount: '4006' }],
    });
  });

  it('a lock date entry names the legal entity it belongs to', async () => {
    const second = await prisma.legalEntity.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Zweite Werkstatt GmbH',
        country_iso: 'AT',
        is_active: true,
      },
    });
    // Two days back: before today in every time zone the lock date is checked in.
    const lockDate = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    for (const legalEntityId of [entity.id, second.id]) {
      await call(
        'patch',
        `/finance/settings/lock-date?legal_entity_id=${legalEntityId}`,
      )
        .send({ lock_date: lockDate })
        .expect(200);
    }

    const locks = (await entries('FinanceSettings')).filter(
      (row) => row.diff?.lock_date,
    );
    expect(locks.map((row) => row.entityLabel).sort()).toEqual(
      [entity.name, second.name].sort(),
    );
  });

  it('another tenant sees none of these entries', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/audit-logs?limit=100')
      .set(
        'Authorization',
        `Bearer ${createTestAuthToken(app.get(AuthService), other)}`,
      )
      .expect(200);
    const types = (response.body as { data: AuditRow[] }).data.map(
      (row) => row.entityType,
    );
    expect(types).not.toContain('RevenueGroup');
    expect(types).not.toContain('LegalEntityAccountingProfile');
  });
});
