import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

const BILLS = '/api/purchase-invoices';

/**
 * AUT-1520: PurchaseInvoiceController and VendorUnbilledController enforce the operation table.
 * AUT-1521: ACCOUNTING reads, posts, cancels and pays; create, update, copy and delete stay closed; unbilled receipts open since AUT-1826.
 */
describe('Purchase invoice permissions (AUT-1520, AUT-1521 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let vendorId: string;
  let invoiceId: string;
  const bearers = {} as Record<
    'OWNER' | 'ADMIN' | 'SALES' | 'ACCOUNTING' | 'TECH',
    string
  >;

  const body = (n: string) => {
    const now = new Date();
    return {
      vendorId,
      vendorInvoiceNumber: `PERM-${n}`,
      invoiceDate: now.toISOString().slice(0, 10),
      dueDate: now.toISOString().slice(0, 10),
      items: [{ description: 'x', quantity: 1, unitPrice: 1 }],
    };
  };
  const call = (
    method: 'get' | 'post' | 'patch' | 'delete',
    url: string,
    auth: string,
    payload?: Record<string, unknown>,
  ) => {
    const req = request(app.getHttpServer())
      [method](url)
      .set('Authorization', auth);
    return payload ? req.send(payload) : req;
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    basePrisma = app.get(PrismaService);
    const authService = app.get(AuthService);
    tenant = await createTestTenant(basePrisma, 'aut1520');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    bearers.OWNER = `Bearer ${createTestAuthToken(authService, tenant)}`;
    for (const role of [
      'ADMIN',
      'SALES',
      'ACCOUNTING',
      'TECH',
    ] as TenantMemberRole[]) {
      bearers[role as 'ADMIN' | 'SALES' | 'ACCOUNTING' | 'TECH'] =
        await createMemberBearer(basePrisma, authService, tenant, role);
    }
    const site = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
      select: { id: true },
    });
    for (const role of ['ADMIN', 'SALES']) {
      const user = await prisma.user.findFirstOrThrow({
        where: { firebaseUid: `e2e-${role.toLowerCase()}-${tenant.tenantId}` },
        select: { id: true },
      });
      await prisma.user.update({
        where: { id: user.id },
        data: { active_site_id: site.id },
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenant.tenantId,
          user_id: user.id,
          site_id: site.id,
          is_active: true,
        },
      });
    }
    vendorId = (
      await prisma.vendor.create({
        data: {
          tenant_id: tenant.tenantId,
          name: 'Perm Vendor',
          email: `perm-vendor-${Date.now()}@example.com`,
          account_number: 'PERM1',
        },
      })
    ).id;
    const created = await call(
      'post',
      BILLS,
      bearers.OWNER,
      body('seed'),
    ).expect(201);
    invoiceId = created.body.id as string;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app);
  });

  const denied: Array<
    [string, 'get' | 'post' | 'patch' | 'delete', () => string, boolean]
  > = [
    ['offset list', 'get', () => `${BILLS}?status=DRAFT&page=1`, false],
    ['capped count', 'get', () => `${BILLS}/capped-count`, false],
    ['summary', 'get', () => `${BILLS}/summary`, false],
    ['detail', 'get', () => `${BILLS}/${invoiceId}`, false],
    ['create', 'post', () => BILLS, true],
    ['update', 'patch', () => `${BILLS}/${invoiceId}`, true],
    [
      'assign legal entity',
      'patch',
      () => `${BILLS}/${invoiceId}/legal-entity`,
      true,
    ],
    ['post', 'patch', () => `${BILLS}/${invoiceId}/post`, false],
    ['pay', 'patch', () => `${BILLS}/${invoiceId}/pay`, false],
    ['cancel', 'patch', () => `${BILLS}/${invoiceId}/cancel`, true],
    [
      'copy as draft',
      'post',
      () => `${BILLS}/${invoiceId}/copy-as-draft`,
      false,
    ],
    ['remove line', 'delete', () => `${BILLS}/${invoiceId}/lines/none`, false],
    ['delete', 'delete', () => `${BILLS}/${invoiceId}`, false],
    [
      'unbilled receipts',
      'get',
      () => `/api/vendors/${vendorId}/unbilled-receipts`,
      false,
    ],
  ];

  const accountingAllowed = new Set([
    'offset list',
    'capped count',
    'summary',
    'detail',
    'assign legal entity',
    'post',
    'pay',
    'cancel',
    'unbilled receipts',
  ]);

  describe.each(['ACCOUNTING', 'TECH'] as const)('role %s', (role) => {
    it.each(
      denied.filter(
        ([name]) => role !== 'ACCOUNTING' || !accountingAllowed.has(name),
      ),
    )('refuses %s with 403', async (_name, method, url, withBody) => {
      await call(
        method,
        url(),
        bearers[role],
        withBody ? body(`deny-${role}`) : undefined,
      ).expect(403);
    });

    it('leaves the invoice untouched', async () => {
      const stored = await prisma.purchaseInvoice.findFirstOrThrow({
        where: { id: invoiceId },
      });
      expect(stored.status).toBe('DRAFT');
    });
  });

  describe('role ACCOUNTING (AUT-1521)', () => {
    it('lists and reads invoices', async () => {
      const auth = bearers.ACCOUNTING;
      await call('get', `${BILLS}?status=DRAFT&page=1`, auth).expect(200);
      await call('get', `${BILLS}/${invoiceId}`, auth).expect(200);
    });

    it('reads unbilled receipts (AUT-1826)', async () => {
      await call(
        'get',
        `/api/vendors/${vendorId}/unbilled-receipts`,
        bearers.ACCOUNTING,
      ).expect(200);
    });

    it('posts, pays and cancels an invoice created by back office', async () => {
      const create = async (n: string) =>
        (await call('post', BILLS, bearers.OWNER, body(n)).expect(201)).body
          .id as string;
      const paidId = await create('acc-pay');
      const posted = await call(
        'patch',
        `${BILLS}/${paidId}/post`,
        bearers.ACCOUNTING,
      ).expect(200);
      await call('patch', `${BILLS}/${paidId}/pay`, bearers.ACCOUNTING, {
        amount: Number(posted.body.total_amount),
      }).expect(200);
      const cancelId = await create('acc-cancel');
      await call(
        'patch',
        `${BILLS}/${cancelId}/post`,
        bearers.ACCOUNTING,
      ).expect(200);
      const cancelled = await call(
        'patch',
        `${BILLS}/${cancelId}/cancel`,
        bearers.ACCOUNTING,
        { reason: 'Zahlendreher' },
      ).expect(200);
      expect(cancelled.body.status).toBe('CANCELLED');
    });
  });

  describe.each(['OWNER', 'ADMIN', 'SALES'] as const)('role %s', (role) => {
    it('lists and reads invoices', async () => {
      const auth = bearers[role];
      await call('get', `${BILLS}?status=DRAFT&page=1`, auth).expect(200);
      const handshake = await request(app.getHttpServer())
        .post('/api/auth/scope-context')
        .set('Authorization', auth)
        .expect(200);
      await request(app.getHttpServer())
        .get(`${BILLS}/capped-count`)
        .set('Authorization', auth)
        .set(SCOPE_CONTEXT_HEADER, handshake.body.scopeContext as string)
        .expect(200);
      await call('get', `${BILLS}/${invoiceId}`, auth).expect(200);
    });

    it('creates, posts and pays an invoice', async () => {
      const auth = bearers[role];
      const created = await call(
        'post',
        BILLS,
        auth,
        body(`ok-${role}`),
      ).expect(201);
      const id = created.body.id as string;
      const posted = await call('patch', `${BILLS}/${id}/post`, auth).expect(
        200,
      );
      await call('patch', `${BILLS}/${id}/pay`, auth, {
        amount: Number(posted.body.total_amount),
      }).expect(200);
    });

    it('cancels a posted bill and copies it as a draft (AUT-1539)', async () => {
      const auth = bearers[role];
      const created = await call(
        'post',
        BILLS,
        auth,
        body(`cancel-${role}`),
      ).expect(201);
      const id = created.body.id as string;
      await call('patch', `${BILLS}/${id}/post`, auth).expect(200);
      const cancelled = await call('patch', `${BILLS}/${id}/cancel`, auth, {
        reason: 'Zahlendreher',
      }).expect(200);
      expect(cancelled.body.status).toBe('CANCELLED');
      expect(cancelled.body.cancel_reason).toBe('Zahlendreher');
      const copy = await call(
        'post',
        `${BILLS}/${id}/copy-as-draft`,
        auth,
      ).expect(201);
      expect(copy.body.status).toBe('DRAFT');
    });

    it('updates an invoice', async () => {
      const auth = bearers[role];
      const created = await call(
        'post',
        BILLS,
        auth,
        body(`upd-${role}`),
      ).expect(201);
      await call(
        'patch',
        `${BILLS}/${created.body.id}`,
        auth,
        body(`upd2-${role}`),
      ).expect(200);
    });

    it('removes a line from an invoice', async () => {
      const auth = bearers[role];
      const two = {
        ...body(`line-${role}`),
        items: [
          { description: 'a', quantity: 1, unitPrice: 1 },
          { description: 'b', quantity: 1, unitPrice: 2 },
        ],
      };
      const created = await call('post', BILLS, auth, two).expect(201);
      const lineId = created.body.lines[0].id as string;
      await call(
        'delete',
        `${BILLS}/${created.body.id}/lines/${lineId}`,
        auth,
      ).expect(200);
    });

    it('deletes a draft invoice', async () => {
      const auth = bearers[role];
      const created = await call(
        'post',
        BILLS,
        auth,
        body(`del-${role}`),
      ).expect(201);
      await call('delete', `${BILLS}/${created.body.id}`, auth).expect(200);
      await call('get', `${BILLS}/${created.body.id}`, auth).expect(404);
    });

    it('reads unbilled receipts', async () => {
      await call(
        'get',
        `/api/vendors/${vendorId}/unbilled-receipts`,
        bearers[role],
      ).expect(200);
    });
  });
});
