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
  let createSupplier: (name: string) => Promise<string>;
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
    createSupplier = vendor;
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

  const csvSpec = (patch: object) => ({
    fileType: 'CSV',
    delimiter: ';',
    charset: 'windows-1252',
    lineEnd: 'CRLF',
    header: false,
    wholeQuantities: true,
    ...patch,
  });
  const createFormat = async (name: string, spec: object) => {
    const res = await api()
      .post('/api/order-setup/formats')
      .set(auth)
      .send({ name, spec: csvSpec(spec) })
      .expect(200);
    return res.body.id as string;
  };

  it('writes header, lines and trailer with a running counter that a second download keeps', async () => {
    const format = await createFormat('Records', {
      headerRecord: [
        { field: 'fixed', text: 'H' },
        { field: 'fileCounter' },
        { field: 'shortOrderNumber' },
      ],
      columns: [{ field: 'partNumber' }, { field: 'quantity' }],
      trailerRecord: [
        { field: 'fixed', text: 'T' },
        { field: 'lineCount' },
        { field: 'totalQuantity' },
      ],
      fileName: '{brand}-{counter}',
      signalFile: '{name}.ok',
    });
    const supplier = await createSupplier('Counter');
    await saveSetting(supplier, {
      method: 'FILE',
      formatId: format,
      shortNumberFrom: 500,
      shortNumberTo: 501,
    }).expect(200);
    const file = async (orderId: string, body: object = {}) => {
      const [group] = (await overview(orderId)).files;
      return download(orderId, group.settingId, body);
    };
    const first = await createOrder(supplier, [parts.vw, parts.bmw]);
    const expected = 'H;1;500\r\n00vw-1;2\r\n00bmw-1;2\r\nT;2;4\r\n';

    const once = await file(first.id);
    expect(once.status).toBe(200);
    expect((once.body as Buffer).toString()).toBe(expected);
    expect(once.headers['content-disposition']).toContain('default-1.csv');
    expect(once.headers['x-order-signal-file']).toBe('default-1.ok');
    const again = await file(first.id, { acknowledgeRepeat: true });
    expect((again.body as Buffer).toString()).toBe(expected);

    const second = await createOrder(supplier, [parts.vw]);
    expect(((await file(second.id)).body as Buffer).toString()).toBe(
      'H;2;501\r\n00vw-1;2\r\nT;1;2\r\n',
    );
    // The range 500 to 501 is used up.
    const third = await createOrder(supplier, [parts.vw]);
    const [group] = (await overview(third.id)).files;
    expect(group.issues).toMatchObject([{ code: 'NO_SHORT_NUMBER' }]);
    expect((await file(third.id)).status).toBe(409);
  });

  const fileText = async (orderId: string, body: object = {}) => {
    const [group] = (await overview(orderId)).files;
    const res = await download(orderId, group.settingId, body).expect(200);
    return (res.body as Buffer).toString();
  };

  it('continues after the sent short numbers when the range changes or the setting is recreated', async () => {
    const format = await createFormat('Short', {
      columns: [{ field: 'shortOrderNumber' }],
    });
    const supplier = await createSupplier('Range');
    const setting = (shortNumberTo: number) => ({
      method: 'FILE',
      formatId: format,
      shortNumberFrom: 500,
      shortNumberTo,
    });
    await saveSetting(supplier, setting(501)).expect(200);
    const next = async () =>
      fileText((await createOrder(supplier, [parts.vw])).id);
    expect(await next()).toBe('500\r\n');
    expect(await next()).toBe('501\r\n');

    const extended = await saveSetting(supplier, setting(502)).expect(200);
    expect(await next()).toBe('502\r\n');

    await api()
      .delete(
        `/api/order-setup/vendors/${supplier}/settings/${extended.body[0].id}`,
      )
      .set(auth)
      .expect(204);
    await saveSetting(supplier, setting(600)).expect(200);
    expect(await next()).toBe('503\r\n');
  });

  it('reserves a short number when the order type is switched to a format with one after a download', async () => {
    const stock = await createFormat('NoShort', {
      columns: [{ field: 'fileCounter' }],
    });
    const urgent = await createFormat('WithShort', {
      columns: [{ field: 'fileCounter' }, { field: 'shortOrderNumber' }],
    });
    const supplier = await createSupplier('Switch');
    await saveSetting(supplier, {
      method: 'FILE',
      formatId: stock,
      shortNumberFrom: 700,
      shortNumberTo: 799,
      orderTypes: [{ name: 'Eil', code: 'E', formatId: urgent }],
    }).expect(200);
    const order = await createOrder(supplier, [parts.vw]);
    expect(await fileText(order.id)).toBe('1\r\n');
    await api()
      .put(`/api/purchase-orders/${order.id}/order-files/order-type`)
      .set(auth)
      .send({ orderType: 'Eil' })
      .expect(200);

    expect((await overview(order.id)).files[0].issues).toEqual([]);
    const again = { acknowledgeRepeat: true };
    expect(await fileText(order.id, again)).toBe('1;700\r\n');
    expect(await fileText(order.id, again)).toBe('1;700\r\n');
  });

  it('uses another format of the same brand for an urgent order', async () => {
    const stock = await createFormat('Stock', {
      columns: [{ field: 'partNumber' }, { field: 'quantity' }],
    });
    const urgent = await createFormat('Urgent', {
      columns: [{ field: 'orderType' }, { field: 'partNumber' }],
    });
    const supplier = await createSupplier('Types');
    await saveSetting(supplier, {
      method: 'FILE',
      brandId: brands.vw,
      formatId: stock,
      orderTypes: [
        { name: 'Lager', code: 'L' },
        { name: 'Eil', code: 'E', formatId: urgent },
      ],
    }).expect(200);
    const fileFor = async (orderType: string) => {
      const order = await createOrder(supplier, [parts.vw]);
      await api()
        .put(`/api/purchase-orders/${order.id}/order-files/order-type`)
        .set(auth)
        .send({ orderType })
        .expect(200);
      const [group] = (await overview(order.id)).files;
      const res = await download(order.id, group.settingId).expect(200);
      return (res.body as Buffer).toString();
    };

    expect(await fileFor('Lager')).toBe('00vw-1;2\r\n');
    expect(await fileFor('Eil')).toBe('E;00vw-1\r\n');
    const inUse = await api()
      .delete(`/api/order-setup/formats/${urgent}`)
      .set(auth)
      .expect(409);
    expect(inUse.body.code).toBe('ORDER_FORMAT_IN_USE');
  });

  it('leaves an order sent by e-mail at the supplier when a file setting is added later', async () => {
    const supplier = await createSupplier('Later');
    const order = await createOrder(supplier, [parts.vw]);
    await api()
      .post(`/api/purchase-orders/${order.id}/mark-as-sent`)
      .set(auth)
      .expect(200);
    await saveSetting(supplier, {
      method: 'FILE',
      formatId: csvFormatId,
    }).expect(200);

    const after = await overview(order.id);
    expect(after).toMatchObject({
      perFile: false,
      notAtSupplier: false,
      files: [],
    });
    const settings = await api()
      .get(`/api/order-setup/vendors/${supplier}/settings`)
      .set(auth)
      .expect(200);
    await download(order.id, settings.body[0].id).expect(409);
  });

  it('keeps an uploaded order at the supplier when its brand gets an own setting', async () => {
    const supplier = await createSupplier('Moved');
    await saveSetting(supplier, {
      method: 'FILE',
      formatId: csvFormatId,
    }).expect(200);
    const order = await createOrder(supplier, [parts.vw]);
    const [first] = (await overview(order.id)).files;
    await download(order.id, first.settingId).expect(200);
    await confirm(order.id, first.settingId).expect(200);
    await saveSetting(supplier, {
      method: 'FILE',
      brandId: brands.vw,
      formatId: csvFormatId,
    }).expect(200);

    const after = await overview(order.id);
    expect(after.notAtSupplier).toBe(false);
    const [moved] = after.files;
    expect(moved.settingId).not.toBe(first.settingId);
    expect(moved.changed).toBe(false);
    expect(moved.uploadedAt).toEqual(expect.any(String));
    // Ordering these lines a second time needs the acknowledgement.
    await download(order.id, moved.settingId).expect(409);
  });

  const unknownId = '00000000-0000-4000-8000-000000000000';
  it.each(['ACCOUNTING', 'TECH'])(
    'answers 403 on every order file endpoint for %s',
    async (role) => {
      const headers = { Authorization: denied[role] };
      const setup = '/api/order-setup';
      const files = `/api/purchase-orders/${unknownId}/order-files`;
      const settings = `${setup}/vendors/${unknownId}/settings`;
      const routes = [
        ['get', files],
        ['put', `${files}/order-type`],
        ['post', `${files}/${unknownId}/download`],
        ['post', `${files}/${unknownId}/confirm`],
        ['get', `${setup}/formats`],
        ['post', `${setup}/formats`],
        ['put', `${setup}/formats/${unknownId}`],
        ['delete', `${setup}/formats/${unknownId}`],
        ['post', `${setup}/preview`],
        ['get', `${setup}/preview-orders?vendorId=${unknownId}`],
        ['get', settings],
        ['put', settings],
        ['delete', `${settings}/${unknownId}`],
      ] as const;

      for (const [method, path] of routes) {
        const res = await api()[method](path).set(headers).send({});
        expect([method, path, res.status]).toEqual([method, path, 403]);
      }
    },
  );
});
