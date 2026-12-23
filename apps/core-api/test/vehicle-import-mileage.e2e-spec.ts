import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { serializeCsv } from '../src/import/csv-parse.util.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const HEADERS = ['external_id', 'vin', 'make', 'model', 'year', 'mileage'];

describe('AUT-3474 vehicle import mileage (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let otherTenant: Awaited<ReturnType<typeof createTestTenant>>;
  let token: string;
  let otherToken: string;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const auth = app.get(AuthService);
    tenant = await createTestTenant(prisma, 'aut3474-import-a');
    otherTenant = await createTestTenant(prisma, 'aut3474-import-b');
    token = createTestAuthToken(auth, tenant);
    otherToken = createTestAuthToken(auth, otherTenant);
    await prisma.user.update({
      where: { firebaseUid: tenant.firebaseUid },
      data: {
        active_site_id: await resolveTestMainSiteId(prisma, tenant.tenantId),
      },
    });
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await cleanupTestTenantGraph(prisma, otherTenant.tenantId);
    await teardownTestApp(app, prisma);
  });

  async function dryRun(mileages: string[], prefix: string) {
    const rows = mileages.map((mileage, index) => [
      `${prefix}-${index}`,
      '',
      'Synthetic',
      'One',
      '2020',
      mileage,
    ]);
    const response = await request(app.getHttpServer())
      .post('/api/imports')
      .set('Authorization', `Bearer ${token}`)
      .field('entityType', 'VEHICLE')
      .field('sourceSystem', 'legacy-dms')
      .field(
        'mapping',
        JSON.stringify(Object.fromEntries(HEADERS.map((h) => [h, h]))),
      )
      .field('options', JSON.stringify({ allow_missing_vin: true }))
      .attach(
        'file',
        Buffer.from(serializeCsv(HEADERS, rows, ';'), 'utf8'),
        'vehicles.csv',
      )
      .expect(201);
    return response.body as { id: string; totals: Record<string, number> };
  }

  it('stores German thousands spellings as whole kilometers in the own tenant', async () => {
    const job = await dryRun(
      ['125000', '125.000', '125 000', '125.000 km'],
      'ok',
    );
    expect(job.totals).toMatchObject({ create: 4, error: 0 });

    await request(app.getHttpServer())
      .post(`/api/imports/${job.id}/apply`)
      .set('Authorization', `Bearer ${token}`)
      .expect(202);

    const own = createTenantAwarePrisma(prisma, tenant.tenantId);
    const stored = await own.vehicle.findMany({
      where: { tenant_id: tenant.tenantId },
      select: { mileage: true },
    });
    expect(stored.map((v) => v.mileage)).toEqual([
      125000, 125000, 125000, 125000,
    ]);
    const other = createTenantAwarePrisma(prisma, otherTenant.tenantId);
    await expect(
      other.vehicle.count({ where: { tenant_id: otherTenant.tenantId } }),
    ).resolves.toBe(0);
  });

  it('reports unreadable, negative and decimal values with the field name', async () => {
    const job = await dryRun(['abc', '-50', '1250,5'], 'bad');
    expect(job.totals).toMatchObject({ create: 0, error: 3 });

    const response = await request(app.getHttpServer())
      .get(`/api/imports/${job.id}/rows?limit=100`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const rows = response.body.data as Array<{
      errors: Array<{ code: string; field: string }>;
    }>;
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.errors).toEqual([
        expect.objectContaining({
          code: 'IMPORT_MILEAGE_INVALID',
          field: 'mileage',
        }),
      ]);
    }

    await request(app.getHttpServer())
      .get(`/api/imports/${job.id}/rows`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(404);
  });
});
