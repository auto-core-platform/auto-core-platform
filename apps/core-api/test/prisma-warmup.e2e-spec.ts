import { randomUUID } from 'node:crypto';
import { INestApplication, Logger } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/**
 * AUT-1268: the warm-up must run through the real extension chain (tenant isolation
 * included) during onModuleInit, where no tenant context exists, and the first
 * workshop order after boot must succeed.
 */
describe('Prisma warm-up on boot (AUT-1268, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string | undefined;
  let logSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;

  beforeAll(async () => {
    logSpy = jest.spyOn(Logger.prototype, 'log');
    warnSpy = jest.spyOn(Logger.prototype, 'warn');
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    logSpy.mockRestore();
    warnSpy.mockRestore();
    if (tenantId) await cleanupTestTenantGraph(prisma, tenantId);
    await teardownTestApp(app, prisma);
  });

  const messages = (spy: jest.SpyInstance) =>
    spy.mock.calls.map(([message]) => String(message));

  it('finishes the warm-up during boot without the failure warning', () => {
    expect(messages(warnSpy).filter((m) => m.includes('warm-up failed'))).toEqual([]);
    expect(messages(logSpy)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^Prisma warm-up finished in \d+ ms\.$/),
      ]),
    );
  });

  it('creates the first workshop order after boot', async () => {
    const tenant = await createTestTenant(prisma, 'aut-1268');
    tenantId = tenant.tenantId;
    const token = app.get(AuthService).createTestToken({
      sub: tenant.firebaseUid,
      email: tenant.email,
      tenantId,
      role: 'ADMIN',
    });
    const customer = await request(app.getHttpServer())
      .post('/api/customers')
      .set('Authorization', `Bearer ${token}`)
      .send({
        first_name: 'Warmup',
        last_name: 'Fixture',
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      })
      .expect(201);
    const vehicle = await createTenantAwarePrisma(prisma, tenantId).vehicle.create({
      data: {
        tenant_id: tenantId,
        vin: `VIN-${randomUUID()}`,
        make: 'VW',
        model: 'Golf',
        year: 2022,
        customer_id: customer.body.id as string,
      },
    });

    const startedAt = Date.now();
    const order = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        customerId: customer.body.id,
        vehicleId: vehicle.id,
        odometer: 1000,
        fuelLevel: 50,
      });
    // Timing goes to the CI log as the before/after reference for AUT-1268.
    process.stdout.write(
      `[AUT-1268] first workshop order after boot: ${Date.now() - startedAt} ms\n`,
    );
    expect(order.status).toBe(201);
  });
});
