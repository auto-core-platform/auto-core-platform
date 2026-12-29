import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../../src/auth/auth.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { teardownTestApp } from '../test-lifecycle.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from '../tenant-test-utils.js';
import { bootstrapE2eApp, deleteDocumentBrandRows } from './e2e-suite.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface LoanerSuiteContext {
  app: INestApplication;
  basePrisma: PrismaService;
  prisma: PrismaService;
  authService: AuthService;
  tenant: TestTenantResult;
  authToken: string;
  siteId: string;
  customerId: string;
  loanerVehicleId: string;
}

/**
 * Loaner e2e setup: one app per file, per test a fresh tenant with one customer
 * and one loaner vehicle. Call inside `describe`; read `context` in hooks and tests.
 */
export function useLoanerSuite(options: {
  label: string;
  plate: string;
  dailyRateCents?: number;
}) {
  const context = {} as LoanerSuiteContext;

  function api(
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    token = context.authToken,
  ) {
    return request(context.app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);
  }

  function createCustomer(name: string) {
    return context.prisma.customer.create({
      data: {
        tenant_id: context.tenant.tenantId,
        first_name: name,
        last_name: 'customer',
        type: 'PRIVATE',
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      },
    });
  }

  /** A reservation starting now, so it can be handed over and billed as one day. */
  async function book(overrides: Record<string, unknown> = {}) {
    const now = Date.now();
    const booking = await api('post', '/api/workshop/loaner-bookings')
      .send({
        loanerVehicleId: context.loanerVehicleId,
        customerId: context.customerId,
        plannedFrom: new Date(now - 60_000).toISOString(),
        plannedTo: new Date(now + DAY_MS / 2).toISOString(),
        ...overrides,
      })
      .expect(201);
    return booking.body.id as string;
  }

  async function handOver(
    overrides: Record<string, unknown> = {},
    protocol: Record<string, unknown> = {},
  ) {
    const id = await book(overrides);
    await api('post', `/api/workshop/loaner-bookings/${id}/hand-over`)
      .send({
        odometerOut: 1000,
        fuelOut: 80,
        driverLicenceChecked: true,
        drivers: [{ isCustomer: true, licenceNoExpiry: true }],
        ...protocol,
      })
      .expect(201);
    return id;
  }

  beforeAll(async () => {
    // Issuing an invoice archives it: the suite runs with the archive fake.
    const { app, basePrisma } = await bootstrapE2eApp();
    Object.assign(context, {
      app,
      basePrisma,
      authService: app.get(AuthService),
    });
  });

  beforeEach(async () => {
    const { basePrisma, authService } = context;
    context.tenant = await createTestTenant(basePrisma, options.label);
    const tenantId = context.tenant.tenantId;
    context.prisma = createTenantAwarePrisma(basePrisma, tenantId);
    context.authToken = createTestAuthToken(authService, context.tenant);
    context.siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    context.customerId = (await createCustomer('demo')).id;
    const vehicle = await context.prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: 'Fabia',
        year: 2022,
        plate: options.plate,
      },
    });
    const fleet = await api('post', '/api/workshop/loaner-vehicles')
      .send({
        vehicleId: vehicle.id,
        displayName: 'Pool Fabia',
        dailyRateCents: options.dailyRateCents,
      })
      .expect(201);
    context.loanerVehicleId = fleet.body.id;
  });

  afterEach(async () => {
    const { basePrisma, prisma, tenant } = context;
    await deleteDocumentBrandRows(basePrisma, prisma, tenant.tenantId);
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId).catch(
      () => undefined,
    );
  });

  afterAll(async () => {
    await teardownTestApp(context.app, context.basePrisma);
  });

  return { context, api, createCustomer, book, handOver };
}
