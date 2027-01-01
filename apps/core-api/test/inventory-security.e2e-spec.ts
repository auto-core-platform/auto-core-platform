import { createE2eApp } from './helpers/e2e-suite.js';

import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { InventoryService } from '../src/inventory/inventory.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { cleanupTestTenantGraph, createTestAuthToken, createTestTenant } from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('InventoryController (e2e) Security', () => {
  let app: INestApplication;
  let authToken: string;
  let prisma: PrismaService;
  let tenantId: string;
  const mockInventoryService = {
    createItem: jest.fn().mockImplementation((dto) => {
      return Promise.resolve({
        id: 'test-id',
        ...dto,
      });
    }),
    findAll: jest.fn().mockResolvedValue([]),
    checkAvailability: jest.fn(),
  };

  beforeAll(async () => {
    app = await createE2eApp((builder) =>
      builder.overrideProvider(InventoryService).useValue(mockInventoryService),
    );
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    const testTenant = await createTestTenant(prisma, 'inventory-security');
    tenantId = testTenant.tenantId;
    authToken = createTestAuthToken(app.get(AuthService), testTenant);
  });

  afterEach(async () => {
    if (tenantId) {
      await cleanupTestTenantGraph(prisma, tenantId);
      tenantId = '';
    }
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  it('should reject requests with missing required fields', () => {
    return request(app.getHttpServer())
      .post('/api/inventory')
        .set('Authorization', `Bearer ${authToken}`)
      .send({
        // missing sku, name, prices
      })
      .expect(400);
  });

  it('should reject requests with invalid types', () => {
    return request(app.getHttpServer())
      .post('/api/inventory')
        .set('Authorization', `Bearer ${authToken}`)
      .send({
        sku: 123, // should be string
        name: 'Test Item',
        cost_price: 'free', // should be number
        retail_price: 100,
      })
      .expect(400);
  });

  it('should reject requests with negative prices', () => {
    return request(app.getHttpServer())
      .post('/api/inventory')
        .set('Authorization', `Bearer ${authToken}`)
      .send({
        sku: 'TEST-SKU',
        name: 'Test Item',
        cost_price: -10,
        retail_price: 100,
      })
      .expect(400);
  });

  it('should accept valid requests', () => {
    return request(app.getHttpServer())
      .post('/api/inventory')
        .set('Authorization', `Bearer ${authToken}`)
      .send({
        sku: 'TEST-SKU-VALID',
        name: 'Valid Item',
        cost_price: 10.5,
        retail_price: 20.0,
        unit: 'l',
        brandId: 1,
      })
      .expect(201)
      .expect((res: any) => {
        expect(res.body.sku).toBe('TEST-SKU-VALID');
      });
  });
});
