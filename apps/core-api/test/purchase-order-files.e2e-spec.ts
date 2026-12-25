import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import iconv from 'iconv-lite';
import request from 'supertest';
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

type Group = {
  settingId: string;
  brandNames: string[];
  downloadCount: number;
  uploadedAt: string | null;
  portalOrderNumber: string | null;
  changed: boolean;
  issues: { line: number; code: string }[];
};
type Overview = {
  perFile: boolean;
  missingBrands: string[];
  notAtSupplier: boolean;
  files: Group[];
};

describe('Purchase order files per brand (e2e, AUT-4579)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenantId: string;
  let vendorId: string;
  let emailVendorId: string;
  let csvFormatId: string;
  let fixedFormatId: string;
  const brands = { vw: 0, bmw: 0 };
  const parts = { vw: '', bmw: '' };
  const auth = { Authorization: '' };
  const denied: Record<string, string> = {};
  const api = () => request(app.getHttpServer());

  const binary = (
    res: request.Response,
    callback: (error: Error | null, body: Buffer) => void,
  ) => {
    const chunks: Buffer[] = [];
    res.on('data', (chunk: Buffer) => chunks.push(chunk));
    res.on('end', () => callback(null, Buffer.concat(chunks)));
  };

  beforeAll(async () => {
    app = await createE2eApp();
    const authService = app.get(AuthService);
    basePrisma = app.get<PrismaService>(PrismaService);
    const testTenant = await createTestTenant(basePrisma);
    tenantId = testTenant.tenantId;
    const prisma = createTenantAwarePrisma(basePrisma, tenantId);
    auth.Authorization = `Bearer ${createTestAuthToken(authService, testTenant)}`;
    for (const role of ['ACCOUNTING', 'TECH'] as const) {
      denied[role] = await createMemberBearer(
        basePrisma,
        authService,
        testTenant,
        role,
      );
    }
    for (const [key, name] of [
      ['vw', 'VW'],
      ['bmw', 'BMW'],
    ] as const) {
      brands[key] = (
        await prisma.brand.create({
          data: {
            tenant_id: tenantId,
            name,
            normalized_name: name.toLowerCase(),
          },
        })
      ).id;
      parts[key] = (
        await prisma.catalogItem.create({
          data: {
            tenant_id: tenantId,
            sku: `00${key}-1`,
            name: `Ölfilter ${name}`,
            brand_id: brands[key],
            retail_price: 10,
          },
        })
      ).id;
    }
    const vendor = async (name: string) =>
      (
        await prisma.vendor.create({
          data: {
            tenant_id: tenantId,
            name,
            email: `${name.toLowerCase()}@vendor.test`,
            own_customer_number: '0042',
            supportedBrands: {
              connect: [{ id: brands.vw }, { id: brands.bmw }],
            },
          },
        })
      ).id;
    vendorId = await vendor('Portal');
    emailVendorId = await vendor('Mail');

    const format = async (name: string, spec: object) => {
      const res = await api()
        .post('/api/order-setup/formats')
        .set(auth)
        .send({
          name,
          spec: {
            delimiter: ';',
            charset: 'windows-1252',
            lineEnd: 'CRLF',
            header: false,
            wholeQuantities: true,
            ...spec,
          },
        })
        .expect(200);
      return res.body.id as string;
    };
    csvFormatId = await format('CSV', {
      fileType: 'CSV',
      columns: [
        { field: 'customerNumber' },
        { field: 'partNumber' },
        { field: 'quantity' },
        { field: 'description' },
      ],
    });
    fixedFormatId = await format('Fixed', {
      fileType: 'FIXED',
      columns: [
        { field: 'partNumber', length: 10 },
        { field: 'quantity', length: 4, pad: 'left', padChar: '0' },
        { field: 'description', length: 14 },
      ],
    });
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app, basePrisma);
  });

  const saveSetting = (vendor: string, body: object) =>
    api()
      .put(`/api/order-setup/vendors/${vendor}/settings`)
      .set(auth)
      .send({ orderTypes: [], ...body });

  const createOrder = async (vendor: string, ids: string[]) => {
    const res = await api()
      .post('/api/purchase-orders')
      .set(auth)
      .send({
        vendorId: vendor,
        items: ids.map((catalogItemId) => ({
          catalogItemId,
          quantity: 2,
          unitCost: 5,
        })),
      });
    if (res.status !== 201) throw new Error(JSON.stringify(res.body));
    return res.body as {
      id: string;
      order_number: string;
      items: { id: string }[];
    };
  };

  const overview = async (id: string) =>
    (await api().get(`/api/purchase-orders/${id}/order-files`).set(auth).expect(200))
      .body as Overview;
  const status = async (id: string) =>
    (await api().get(`/api/purchase-orders/${id}`).set(auth).expect(200)).body
      .status as string;
  const download = (id: string, settingId: string, body: object = {}) =>
    api()
      .post(`/api/purchase-orders/${id}/order-files/${settingId}/download`)
      .set(auth)
      .send(body)
      .buffer(true)
      .parse(binary);
  const confirm = (id: string, settingId: string, body: object = {}) =>
    api()
      .post(`/api/purchase-orders/${id}/order-files/${settingId}/confirm`)
      .set(auth)
      .send(body);

  it('keeps a supplier with e-mail or without any setting on send and mark as sent', async () => {
    const order = await createOrder(emailVendorId, [parts.vw]);
    expect((await overview(order.id)).perFile).toBe(false);
    await saveSetting(emailVendorId, { method: 'EMAIL' }).expect(200);
    expect((await overview(order.id)).perFile).toBe(false);
    await api()
      .post(`/api/purchase-orders/${order.id}/mark-as-sent`)
      .set(auth)
      .expect(200);
  });

  it('names the brand without a setting, then uses the default of the supplier', async () => {
    await saveSetting(vendorId, {
      method: 'FILE',
      brandId: brands.vw,
      formatId: csvFormatId,
    }).expect(200);
    const order = await createOrder(vendorId, [parts.vw, parts.bmw]);

    const before = await overview(order.id);
    expect(before.perFile).toBe(true);
    expect(before.missingBrands).toEqual(['BMW']);

    await saveSetting(vendorId, {
      method: 'FILE',
      formatId: fixedFormatId,
    }).expect(200);
    const after = await overview(order.id);
    expect(after.missingBrands).toEqual([]);
    expect(after.files.map((f) => f.brandNames)).toEqual([['VW'], ['BMW']]);
  });

  it('builds one file per brand byte by byte and marks the order sent after the second confirmation', async () => {
    await saveSetting(vendorId, {
      method: 'FILE',
      brandId: brands.bmw,
      formatId: fixedFormatId,
    }).expect(200);
    const order = await createOrder(vendorId, [parts.vw, parts.bmw]);
    const [vw, bmw] = (await overview(order.id)).files;

    // The classic ways would skip a file.
    for (const path of ['mark-as-sent', 'send']) {
      const res = await api()
        .post(`/api/purchase-orders/${order.id}/${path}`)
        .set(auth)
        .send({})
        .expect(409);
      expect(res.body.code).toBe('ORDER_FILE_CONFIRM_REQUIRED');
    }
    await confirm(order.id, vw.settingId).expect(400);

    const csv = await download(order.id, vw.settingId).expect(200);
    expect(csv.body).toEqual(
      iconv.encode('0042;00vw-1;2;Ölfilter VW\r\n', 'win1252'),
    );
    const fixed = await download(order.id, bmw.settingId).expect(200);
    expect(fixed.body).toEqual(
      iconv.encode('00bmw-1   0002Ölfilter BMW  \r\n', 'win1252'),
    );
    expect(await status(order.id)).toBe('DRAFT');

    await download(order.id, vw.settingId).expect(409);
    await download(order.id, vw.settingId, { acknowledgeRepeat: true }).expect(
      200,
    );

    await confirm(order.id, vw.settingId, {
      portalOrderNumber: 'VW-77',
    }).expect(200);
    expect(await status(order.id)).toBe('DRAFT');

    const twice = await Promise.all([
      confirm(order.id, bmw.settingId),
      confirm(order.id, bmw.settingId),
    ]);
    expect(twice.map((r) => r.status)).toEqual([200, 200]);
    expect(await status(order.id)).toBe('SENT');

    const done = await overview(order.id);
    expect(done.notAtSupplier).toBe(false);
    expect(done.files[0]).toMatchObject({
      downloadCount: 2,
      portalOrderNumber: 'VW-77',
    });
    const stored = await createTenantAwarePrisma(
      basePrisma,
      tenantId,
    ).purchaseOrderFile.findMany({ where: { purchase_order_id: order.id } });
    expect(stored).toHaveLength(3);
    for (const file of stored) {
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(file.created_by_user_id).toEqual(expect.any(String));
    }

    await api()
      .patch(`/api/purchase-orders/${order.id}/items/${order.items[0].id}`)
      .set(auth)
      .send({ quantity: 3 })
      .expect(200);
    const changed = await overview(order.id);
    expect(changed.notAtSupplier).toBe(true);
    expect(changed.files[0].changed).toBe(true);
  });

  it('refuses a file with decimals for a whole-number format and lists the line', async () => {
    const oil = await createTenantAwarePrisma(
      basePrisma,
      tenantId,
    ).catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: 'OIL',
        name: 'Oil',
        unit: 'l',
        brand_id: brands.vw,
        retail_price: 10,
      },
    });
    const order = await createOrder(vendorId, [oil.id]);
    await api()
      .patch(`/api/purchase-orders/${order.id}/items/${order.items[0].id}`)
      .set(auth)
      .send({ quantity: 1.5 })
      .expect(200);
    const [file] = (await overview(order.id)).files;

    expect(file.issues).toEqual([
      { line: 1, field: 'quantity', code: 'NOT_WHOLE' },
    ]);
    await download(order.id, file.settingId).expect(422);
  });

  it('previews a format with a real order', async () => {
    const order = await createOrder(vendorId, [parts.vw]);
    const res = await api()
      .post('/api/order-setup/preview')
      .set(auth)
      .send({
        purchaseOrderId: order.id,
        spec: {
          fileType: 'CSV',
          delimiter: ',',
          charset: 'utf-8',
          lineEnd: 'LF',
          header: true,
          wholeQuantities: false,
          columns: [{ field: 'orderNumber', header: 'Nr' }],
        },
      })
      .expect(200);
    expect(res.body).toEqual({
      content: `Nr\n${order.order_number}\n`,
      issues: [],
    });
  });

  it('refuses a portal address without https and a format in use', async () => {
    await saveSetting(vendorId, {
      method: 'PORTAL',
      portalUrl: 'http://portal.test',
    }).expect(400);
    const res = await api()
      .delete(`/api/order-setup/formats/${csvFormatId}`)
      .set(auth)
      .expect(409);
    expect(res.body.code).toBe('ORDER_FORMAT_IN_USE');
  });

  it.each(['ACCOUNTING', 'TECH'])('answers 403 for %s', async (role) => {
    const headers = { Authorization: denied[role] };
    const order = await createOrder(vendorId, [parts.vw]);
    const [file] = (await overview(order.id)).files;
    const base = `/api/purchase-orders/${order.id}/order-files`;
    await api().get(base).set(headers).expect(403);
    await api().put(`${base}/order-type`).set(headers).send({}).expect(403);
    await api()
      .post(`${base}/${file.settingId}/download`)
      .set(headers)
      .expect(403);
    await api()
      .post(`${base}/${file.settingId}/confirm`)
      .set(headers)
      .expect(403);
    await api().get('/api/order-setup/formats').set(headers).expect(403);
    await api().post('/api/order-setup/formats').set(headers).send({}).expect(403);
    await api()
      .put(`/api/order-setup/vendors/${vendorId}/settings`)
      .set(headers)
      .send({})
      .expect(403);
  });
});
