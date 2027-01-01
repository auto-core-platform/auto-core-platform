import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { TenantMemberRole } from '@prisma/client';
import { Readable } from 'node:stream';
import request from 'supertest';
import sharp from 'sharp';
import { AppModule } from '../src/app.module.js';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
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

/** In-memory stand-in for the two storage calls of the bill document. */
function memoryStorage() {
  const objects = new Map<string, { body: Buffer; contentType: string }>();
  return {
    publishImmutableObject: (params: {
      key: string;
      body: Buffer;
      contentType: string;
    }) => {
      objects.set(params.key, params);
      return Promise.resolve();
    },
    getPdfStream: ({ key }: { key: string }) => {
      const object = objects.get(key);
      if (!object) return Promise.reject(new Error(`no object ${key}`));
      return Promise.resolve({
        stream: Readable.from([object.body]),
        contentType: object.contentType,
        contentLength: object.body.length,
      });
    },
  };
}

/**
 * AUT-1520: PurchaseInvoiceController and VendorUnbilledController enforce the operation table.
 * AUT-1521: ACCOUNTING reads, posts, cancels and pays; unbilled receipts open since AUT-1826.
 * AUT-3257: ACCOUNTING also creates, updates, copies, deletes drafts and attaches the document; SALES no longer pays.
 */
describe('Purchase invoice permissions (AUT-1520, AUT-1521 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let vendorId: string;
  let invoiceId: string;
  let previousBucket: string | undefined;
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
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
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
    previousBucket = process.env.INVOICE_PDF_BUCKET;
    process.env.INVOICE_PDF_BUCKET = 'e2e-purchase-documents';
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PdfStorage)
      .useValue(memoryStorage())
      .compile();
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
    // Capturing a bill is site-scoped: the member needs an active site, ACCOUNTING too (AUT-3257).
    for (const role of ['ADMIN', 'SALES', 'ACCOUNTING']) {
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
    if (previousBucket === undefined) delete process.env.INVOICE_PDF_BUCKET;
    else process.env.INVOICE_PDF_BUCKET = previousBucket;
  });

  type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
  /** Every route under /purchase-invoices plus what a bill line of a supplier can be linked to. */
  const endpoints: Array<[string, Method, () => string, boolean]> = [
    ['offset list', 'get', () => `${BILLS}?status=DRAFT&page=1`, false],
    ['capped count', 'get', () => `${BILLS}/capped-count`, false],
    ['summary', 'get', () => `${BILLS}/summary`, false],
    ['tax policy', 'get', () => `${BILLS}/tax-policy`, false],
    [
      'duplicate check',
      'get',
      () =>
        `${BILLS}/duplicate-check?vendorId=${vendorId}&vendorInvoiceNumber=x`,
      false,
    ],
    ['detail', 'get', () => `${BILLS}/${invoiceId}`, false],
    ['create', 'post', () => BILLS, true],
    ['update', 'patch', () => `${BILLS}/${invoiceId}`, true],
    [
      'assign legal entity',
      'patch',
      () => `${BILLS}/${invoiceId}/legal-entity`,
      true,
    ],
    ['upload document', 'post', () => `${BILLS}/${invoiceId}/document`, false],
    ['download document', 'get', () => `${BILLS}/${invoiceId}/document`, false],
    ['post', 'patch', () => `${BILLS}/${invoiceId}/post`, false],
    ['pay', 'patch', () => `${BILLS}/${invoiceId}/pay`, false],
    [
      'cancel payment',
      'patch',
      () => `${BILLS}/${invoiceId}/payments/none/cancel`,
      false,
    ],
    ['hold', 'put', () => `${BILLS}/${invoiceId}/hold`, false],
    ['release hold', 'post', () => `${BILLS}/${invoiceId}/hold/release`, false],
    ['cancel', 'patch', () => `${BILLS}/${invoiceId}/cancel`, true],
    [
      'counter entry',
      'post',
      () => `${BILLS}/${invoiceId}/counter-entry`,
      true,
    ],
    [
      'copy as draft',
      'post',
      () => `${BILLS}/${invoiceId}/copy-as-draft`,
      false,
    ],
    [
      'return to supplier',
      'post',
      () => `${BILLS}/${invoiceId}/return-to-vendor`,
      false,
    ],
    [
      'expected supplier credits',
      'get',
      () => '/api/vendor-credit-notes/expected',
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
    [
      'linkable vehicle purchases',
      'get',
      () => `/api/vendors/${vendorId}/vehicle-purchases`,
      false,
    ],
  ];

  describe('role TECH', () => {
    it.each(endpoints)(
      'refuses %s with 403',
      async (_name, method, url, withBody) => {
        await call(
          method,
          url(),
          bearers.TECH,
          withBody ? body('deny-TECH') : undefined,
        ).expect(403);
      },
    );

    it('leaves the invoice untouched', async () => {
      const stored = await prisma.purchaseInvoice.findFirstOrThrow({
        where: { id: invoiceId },
      });
      expect(stored.status).toBe('DRAFT');
    });
  });

  describe('role SALES (AUT-3257)', () => {
    it.each(
      endpoints.filter(([name]) => ['pay', 'cancel payment'].includes(name)),
    )('refuses %s with 403', async (_name, method, url) => {
      await call(method, url(), bearers.SALES).expect(403);
    });
  });

  describe('role ACCOUNTING (AUT-3257)', () => {
    const create = async (n: string, extraLine = false) => {
      const payload = body(n);
      const res = await call('post', BILLS, bearers.ACCOUNTING, {
        ...payload,
        items: extraLine
          ? [...payload.items, { description: 'y', quantity: 1, unitPrice: 2 }]
          : payload.items,
      }).expect(201);
      return res.body as { id: string; lines: Array<{ id: string }> };
    };

    it('reads lists, detail and unbilled receipts', async () => {
      const auth = bearers.ACCOUNTING;
      await call('get', `${BILLS}?status=DRAFT&page=1`, auth).expect(200);
      await call('get', `${BILLS}/summary`, auth).expect(200);
      await call('get', `${BILLS}/tax-policy`, auth).expect(200);
      await call('get', `${BILLS}/${invoiceId}`, auth).expect(200);
      await call(
        'get',
        `/api/vendors/${vendorId}/unbilled-receipts`,
        auth,
      ).expect(200);
      await call(
        'get',
        `/api/vendors/${vendorId}/vehicle-purchases`,
        auth,
      ).expect(200);
    });

    it('uploads a document and downloads the same bytes', async () => {
      const auth = bearers.ACCOUNTING;
      const { id } = await create('acc-doc');
      const file = Buffer.from('%PDF-1.4 miete');
      await call('get', `${BILLS}/${id}/document`, auth).expect(404);
      await request(app.getHttpServer())
        .post(`${BILLS}/${id}/document`)
        .set('Authorization', auth)
        .attach('file', file, 'miete.pdf')
        .expect(200);
      const detail = await call('get', `${BILLS}/${id}`, auth).expect(200);
      expect(detail.body.document).toMatchObject({
        filename: 'miete.pdf',
        contentType: 'application/pdf',
        sizeBytes: file.length,
      });
      const download = await call('get', `${BILLS}/${id}/document`, auth)
        .buffer(true)
        .parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => done(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect(download.body).toEqual(file);
    });

    it('AUT-3268: stores several photos sent as repeated file parts as one PDF', async () => {
      const auth = bearers.ACCOUNTING;
      const { id } = await create('acc-pages');
      const photo = await sharp({
        create: { width: 30, height: 40, channels: 3, background: '#336699' },
      })
        .jpeg()
        .toBuffer();
      await request(app.getHttpServer())
        .post(`${BILLS}/${id}/document`)
        .set('Authorization', auth)
        .attach('file', photo, 'seite-1.jpg')
        .attach('file', photo, 'seite-2.jpg')
        .expect(200);
      const detail = await call('get', `${BILLS}/${id}`, auth).expect(200);
      expect(detail.body.document).toMatchObject({
        filename: 'seite-1.pdf',
        contentType: 'application/pdf',
      });
    });

    it('creates, updates, removes a line and deletes a draft', async () => {
      const auth = bearers.ACCOUNTING;
      const draft = await create('acc-draft', true);
      await call(
        'patch',
        `${BILLS}/${draft.id}`,
        auth,
        body('acc-draft-2'),
      ).expect(200);
      const second = await create('acc-lines', true);
      await call(
        'delete',
        `${BILLS}/${second.id}/lines/${second.lines[0].id}`,
        auth,
      ).expect(200);
      await call('delete', `${BILLS}/${draft.id}`, auth).expect(200);
      await call('get', `${BILLS}/${draft.id}`, auth).expect(404);
    });

    it('posts, pays, cancels the payment, cancels and copies the bill', async () => {
      const auth = bearers.ACCOUNTING;
      const { id } = await create('acc-flow');
      const posted = await call('patch', `${BILLS}/${id}/post`, auth).expect(
        200,
      );
      const paid = await call('patch', `${BILLS}/${id}/pay`, auth, {
        amount: Number(posted.body.total_amount),
      }).expect(200);
      const paymentId = (paid.body.payments as Array<{ id: string }>)[0].id;
      await call('patch', `${BILLS}/${id}/payments/${paymentId}/cancel`, auth, {
        reason: 'Fehlbuchung',
      }).expect(200);
      const cancelled = await call('patch', `${BILLS}/${id}/cancel`, auth, {
        reason: 'Zahlendreher',
      }).expect(200);
      expect(cancelled.body.status).toBe('CANCELLED');
      const copy = await call(
        'post',
        `${BILLS}/${id}/copy-as-draft`,
        auth,
      ).expect(201);
      expect(copy.body.status).toBe('DRAFT');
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

    it('creates and posts an invoice; only SALES may not pay it', async () => {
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
      }).expect(role === 'SALES' ? 403 : 200);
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

    it.each(['unbilled-receipts', 'vehicle-purchases'])(
      'reads %s of a supplier',
      async (list) => {
        await call(
          'get',
          `/api/vendors/${vendorId}/${list}`,
          bearers[role],
        ).expect(200);
      },
    );
  });
});
