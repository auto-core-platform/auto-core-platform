import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';
type Role = 'OWNER' | 'ADMIN' | 'SALES';

const SEASONS = {
  summerSwapMonth: 4,
  summerSwapDay: 1,
  winterSwapMonth: 10,
  winterSwapDay: 15,
  dueForSwapDays: 14,
};

/** AUT-3453: prices, fees and public appointment types are changed by OWNER and ADMIN; SALES only reads. */
describe('Price and appointment type permissions (AUT-3453 e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  const bearer = {} as Record<Role, string>;

  const call = (method: Method, url: string, role: Role, body?: object) => {
    const req = request(app.getHttpServer())
      [method](url)
      .set('Authorization', bearer[role]);
    return body ? req.send(body) : req;
  };

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get<PrismaService>(PrismaService);
    tenant = await createTestTenant(prisma, 'aut3453');
    const auth = app.get(AuthService);
    bearer.OWNER = `Bearer ${createTestAuthToken(auth, tenant)}`;
    bearer.ADMIN = await createMemberBearer(prisma, auth, tenant, 'ADMIN');
    bearer.SALES = await createMemberBearer(prisma, auth, tenant, 'SALES');

    // The first request creates the default site; SALES works on it, so only the permission can say 403.
    await call('get', '/api/labor/categories', 'OWNER').expect(200);
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    const site = await tenantPrisma.site.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
    });
    for (const role of ['ADMIN', 'SALES'] as const) {
      const member = await prisma.user.findFirstOrThrow({
        where: { firebaseUid: `e2e-${role.toLowerCase()}-${tenant.tenantId}` },
      });
      await prisma.user.update({
        where: { id: member.id },
        data: { active_site_id: site.id },
      });
      await tenantPrisma.siteMembership.create({
        data: {
          tenant_id: tenant.tenantId,
          user_id: member.id,
          site_id: site.id,
          is_active: true,
        },
      });
    }
    await call('patch', '/api/online-booking/settings', 'OWNER', {
      enabled: true,
    }).expect(200);
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  it.each(['OWNER', 'ADMIN'] as const)(
    'WHEN %s changes rates, work values, categories, appointment types and the storage fee THEN each change is saved',
    async (role) => {
      const category = await call('post', '/api/labor/categories', role, {
        name: `AUT-3453 ${role}`,
      }).expect(201);
      const categoryId = (category.body as { id: string }).id;
      await call('patch', `/api/labor/categories/${categoryId}`, role, {
        sort_order: 2,
      }).expect(200);

      const operation = await call('post', '/api/labor/operations', role, {
        code: `A3453-${role}`,
        description: 'Synthetic work value',
        standardAw: 1,
        hourlyRate: 100,
      }).expect(201);
      const operationId = (operation.body as { id: string }).id;
      await call('patch', `/api/labor/operations/${operationId}`, role, {
        standardAw: 2,
      }).expect(200);
      await call('post', '/api/labor/operations/bulk-rate', role, {
        hourlyRate: 120,
      }).expect(201);
      await call('delete', `/api/labor/operations/${operationId}`, role).expect(
        200,
      );
      await call('delete', `/api/labor/categories/${categoryId}`, role).expect(
        200,
      );

      const type = await call(
        'post',
        '/api/online-booking/appointment-types',
        role,
        { name: `Type ${role}`, defaultDurationMinutes: 30 },
      ).expect(201);
      await call(
        'patch',
        `/api/online-booking/appointment-types/${(type.body as { id: string }).id}`,
        role,
        { isActive: false },
      ).expect(200);

      await call('put', '/api/tyre-sets/settings', role, {
        ...SEASONS,
        storageFeeCents: 4500,
      }).expect(200);
    },
  );

  describe('WHEN the role is SALES', () => {
    let categoryId: string;
    let operationId: string;
    let typeId: string;

    beforeAll(async () => {
      const category = await call('post', '/api/labor/categories', 'OWNER', {
        name: 'AUT-3453 kept',
      }).expect(201);
      categoryId = (category.body as { id: string }).id;
      const operation = await call('post', '/api/labor/operations', 'OWNER', {
        code: 'A3453-KEPT',
        description: 'Kept work value',
        standardAw: 1,
        hourlyRate: 100,
      }).expect(201);
      operationId = (operation.body as { id: string }).id;
      const types = await call(
        'get',
        '/api/online-booking/appointment-types',
        'OWNER',
      ).expect(200);
      typeId = (types.body as Array<{ id: string; isActive: boolean }>).find(
        (type) => type.isActive,
      )!.id;
      await call('put', '/api/tyre-sets/settings', 'OWNER', {
        ...SEASONS,
        storageFeeCents: 3000,
      }).expect(200);
    });

    const writes: Array<[string, Method, () => string, object | undefined]> = [
      [
        'change all hourly rates',
        'post',
        () => '/api/labor/operations/bulk-rate',
        { hourlyRate: 1 },
      ],
      [
        'change a work value',
        'patch',
        () => `/api/labor/operations/${operationId}`,
        { standardAw: 9 },
      ],
      [
        'delete a work value',
        'delete',
        () => `/api/labor/operations/${operationId}`,
        undefined,
      ],
      [
        'create a category',
        'post',
        () => '/api/labor/categories',
        { name: 'AUT-3453 sales' },
      ],
      [
        'change a category',
        'patch',
        () => `/api/labor/categories/${categoryId}`,
        { sort_order: 9 },
      ],
      [
        'delete a category',
        'delete',
        () => `/api/labor/categories/${categoryId}`,
        undefined,
      ],
      [
        'create an appointment type',
        'post',
        () => '/api/online-booking/appointment-types',
        { name: 'Sales type', defaultDurationMinutes: 30 },
      ],
      [
        'switch off an appointment type',
        'patch',
        () => `/api/online-booking/appointment-types/${typeId}`,
        { isActive: false },
      ],
      [
        'change the storage fee',
        'put',
        () => '/api/tyre-sets/settings',
        { ...SEASONS, storageFeeCents: 1 },
      ],
    ];

    it.each(writes)('answers 403 on: %s', async (_name, method, url, body) => {
      await call(method, url(), 'SALES', body).expect(403);
    });

    it('still reads work values and categories, unchanged', async () => {
      const stored = await call(
        'get',
        `/api/labor/operations/${operationId}`,
        'SALES',
      ).expect(200);
      expect(stored.body).toMatchObject({
        hourlyRate: 100,
        standardAw: 1,
        isActive: true,
      });
      await call('get', '/api/labor/categories', 'SALES').expect(200);
      await call('get', '/api/labor/operations?search=Kept', 'SALES').expect(
        200,
      );
    });

    it('still reads the appointment types, all still active as before', async () => {
      const types = await call(
        'get',
        '/api/online-booking/appointment-types',
        'SALES',
      ).expect(200);
      expect(types.body).toContainEqual(
        expect.objectContaining({ id: typeId, isActive: true }),
      );
    });

    it('still reads the storage fee, unchanged', async () => {
      const settings = await call(
        'get',
        '/api/tyre-sets/settings',
        'SALES',
      ).expect(200);
      expect(settings.body).toMatchObject({
        ...SEASONS,
        storageFeeCents: 3000,
      });
    });
  });
});
