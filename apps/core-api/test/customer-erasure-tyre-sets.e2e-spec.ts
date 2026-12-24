import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { TyreSetStatus } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import {
  createGlobalValidationPipe,
  GlobalExceptionFilter,
} from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

describe('GDPR erasure with tyre sets in storage (AUT-4169, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prismaT: PrismaService;
  let tenantId: string;
  let token: string;
  let customerId: string;
  let mainSiteId: string;
  let branchSiteId: string;
  let mainSiteName: string;

  const erase = () =>
    request(app.getHttpServer())
      .post(`/api/customers/${customerId}/erase`)
      .set('Authorization', `Bearer ${token}`);

  const customerRow = () =>
    prismaT.customer.findFirstOrThrow({
      where: { id: customerId, tenant_id: tenantId },
    });

  const seedSet = (number: string, siteId: string, status: TyreSetStatus) =>
    prismaT.tyreSet.create({
      data: {
        tenant_id: tenantId,
        customer_id: customerId,
        site_id: siteId,
        number,
        label: number,
        season: 'WINTER',
        status,
      },
    });

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    app.useGlobalFilters(new GlobalExceptionFilter());
    await app.init();

    basePrisma = app.get<PrismaService>(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'aut4169');
    tenantId = tenant.tenantId;
    prismaT = createTenantAwarePrisma(basePrisma, tenantId);
    token = createTestAuthToken(app.get(AuthService), tenant, {
      role: 'OWNER',
    });

    const main = await prismaT.site.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    mainSiteId = main.id;
    mainSiteName = main.name;
    const branch = await prismaT.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: main.legal_entity_id,
        code: 'BRANCH',
        name: 'AUT-4169 branch',
      },
    });
    branchSiteId = branch.id;
  });

  beforeEach(async () => {
    const created = await request(app.getHttpServer())
      .post('/api/customers')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'PRIVATE', first_name: 'Rita', last_name: 'Reifen' })
      .expect(201);
    customerId = created.body.id;
  });

  afterEach(async () => {
    await prismaT.tyreSet.deleteMany({ where: { tenant_id: tenantId } });
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app);
  });

  it('WHEN sets are stored at two sites THEN the erasure answers 409, names them with links and changes nothing', async () => {
    const first = await seedSet('TS-000001', mainSiteId, 'IN_STORAGE');
    const second = await seedSet('TS-000002', branchSiteId, 'IN_STORAGE');
    await seedSet('TS-000003', mainSiteId, 'RETURNED');

    const res = await erase().expect(409);

    expect(res.body).toMatchObject({
      code: 'CUSTOMER_ERASE_TYRE_SETS_STORED',
      params: { count: '2', numbers: 'TS-000001, TS-000002' },
      tyreSets: [
        { set: first, siteName: mainSiteName },
        { set: second, siteName: 'AUT-4169 branch' },
      ].map(({ set, siteName }) => ({
        id: set.id,
        number: set.number,
        href: `/workshop/tyre-storage/${set.id}`,
        siteId: set.site_id,
        siteName,
      })),
    });
    await expect(customerRow()).resolves.toMatchObject({
      first_name: 'Rita',
      last_name: 'Reifen',
    });
    await expect(
      prismaT.auditLog.count({
        where: {
          tenant_id: tenantId,
          entity_id: customerId,
          source: 'GDPR_ERASURE',
        },
      }),
    ).resolves.toBe(0);
  });

  it('WHEN an order is open and a set is stored THEN one refusal counts both and the status lists both (AUT-2819)', async () => {
    const stored = await seedSet('TS-000009', mainSiteId, 'IN_STORAGE');
    const order = await prismaT.salesOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: mainSiteId,
        // Unique per attempt: a Jest retry gets a new customer but keeps the old order.
        order_number: `SO-${customerId}`,
        total_amount: 0,
        customer_id: customerId,
        status: 'CONFIRMED',
      },
    });

    const refused = await erase().expect(409);
    expect(refused.body).toMatchObject({
      code: 'CUSTOMER_ERASURE_BLOCKED',
      count: '2',
    });
    const status = await request(app.getHttpServer())
      .get(`/api/customers/${customerId}/erasure-status`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(status.body.state).toBe('BLOCKED');
    expect(status.body.blockers.items).toEqual([
      expect.objectContaining({
        category: 'OPEN_SALES_ORDER',
        reference: order.order_number,
      }),
      expect.objectContaining({
        category: 'STORED_TYRE_SET',
        reference: 'TS-000009',
        tyreSet: expect.objectContaining({
          href: `/workshop/tyre-storage/${stored.id}`,
          siteName: mainSiteName,
        }),
      }),
    ]);

    // With the order gone the set alone still refuses, with its own message.
    await prismaT.salesOrder.updateMany({
      where: { tenant_id: tenantId, id: order.id },
      data: { status: 'CANCELLED' },
    });
    const onlySet = await erase().expect(409);
    expect(onlySet.body.code).toBe('CUSTOMER_ERASE_TYRE_SETS_STORED');
  });

  it('WHEN no set is in storage any more THEN the erasure goes through', async () => {
    await seedSet('TS-000004', mainSiteId, 'RETURNED');
    await seedSet('TS-000005', branchSiteId, 'DISPOSED');
    await seedSet('TS-000006', mainSiteId, 'ON_VEHICLE');
    await seedSet('TS-000007', mainSiteId, 'NEW');

    await erase().expect(201);

    await expect(customerRow()).resolves.toMatchObject({
      first_name: 'Anonymisiert',
    });
  });

  it('WHEN the customer with a stored set is deleted normally THEN the refusal names tyre sets', async () => {
    await seedSet('TS-000008', mainSiteId, 'IN_STORAGE');

    const res = await request(app.getHttpServer())
      .delete(`/api/customers/${customerId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(400);

    expect(res.body.code).toBe('CUSTOMER_HAS_ACTIVE_REFERENCES');
    expect(res.body.message).toContain('tyre sets');
  });
});
