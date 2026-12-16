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
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('AUT-2647 audit diff with select (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let authHeader: string;
  let customerId: string;
  let vehicleSeq = 0;

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'audit-select-diff');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    authHeader = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
    customerId = (
      await prisma.customer.create({
        data: {
          address_street: 'Teststraße 1',
          address_zip: '1010',
          address_city: 'Wien',
          address_country: 'AT',
          tenant_id: tenantId,
          first_name: 'Audit',
          last_name: 'Diff',
          email: 'audit-diff@test.com',
          phone: '+43 660 000000',
          type: 'PRIVATE',
        },
      })
    ).id;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app, basePrisma);
  });

  const createVehicle = async (): Promise<string> => {
    vehicleSeq += 1;
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customerId,
        make: 'Skoda',
        model: 'Fabia',
        year: 2018,
        vin: `TESTVIN12345678${vehicleSeq}`,
        plate: `W-123${vehicleSeq}AB`,
      },
    });
    return vehicle.id;
  };

  const createOrder = async () => {
    const vehicleId = await createVehicle();
    return request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', authHeader)
      .send({
        customerId,
        vehicleId,
        odometer: 50000,
        fuelLevel: 75,
        notes: 'Audit diff',
      })
      .expect(201);
  };

  const financeUpdates = () =>
    prisma.auditLog.findMany({
      where: {
        tenant_id: tenantId,
        entity_type: 'FinanceSettings',
        action: 'UPDATE',
      },
      orderBy: { occurred_at: 'asc' },
    });

  it('scenario 1: a new workshop order audits only the counter in FinanceSettings', async () => {
    await createOrder();
    const rows = await financeUpdates();
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const changed = (row.changed_fields as string[]).filter(
        (f) => f !== 'workshop_order_prefix' && f !== 'updatedAt',
      );
      expect(changed).toEqual(['next_workshop_order_number']);
      expect(Object.keys(row.after as object)).toContain('lock_date');
    }
  });

  it('scenario 5: the hash chain stays valid for rows written after the fix', async () => {
    await createOrder();
    await request(app.getHttpServer())
      .post('/api/audit-logs/integrity/check')
      .set('Authorization', authHeader)
      .expect(200)
      .expect((res) => {
        expect(res.body).toMatchObject({
          status: 'OK',
          firstBrokenIndex: null,
        });
      });
  });

  it('scenario 4: onlyRealChanges hides a legacy noise row without changing it', async () => {
    const noise = await prisma.auditLog.create({
      data: {
        tenant_id: tenantId,
        entity_type: 'FinanceSettings',
        entity_id: 'legacy-noise',
        action: 'UPDATE',
        actor_type: 'USER',
        before: { id: 'x', lock_date: null, invoice_prefix: 'RE-' },
        after: { invoice_prefix: 'RE-' },
        diff: { lock_date: { before: null, after: null } },
        changed_fields: ['lock_date'],
      },
    });
    const list = (query: string) =>
      request(app.getHttpServer())
        .get(`/api/audit-logs?entityId=legacy-noise${query}`)
        .set('Authorization', authHeader)
        .expect(200);

    const ids = (res: { body: { data: { id: string }[] } }) =>
      res.body.data.map((r) => r.id);
    expect(ids(await list(''))).toContain(noise.id);
    expect(ids(await list('&onlyRealChanges=true'))).not.toContain(noise.id);
    const stored = await prisma.auditLog.findUniqueOrThrow({
      where: { id: noise.id },
    });
    expect(stored.after).toEqual({ invoice_prefix: 'RE-' });
  });
});
