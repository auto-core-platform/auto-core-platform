import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { INestApplication } from '@nestjs/common';
import { WorkshopMediaPurpose } from '@prisma/client';
import sharp from 'sharp';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { createObjectStorage } from '../src/common/storage/object-storage.factory.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createEstimateTestApp,
  createOrderWithTask,
} from './support/estimate-test-app.js';
import { createRoleBearer } from './helpers/role-session.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';

const STORAGE_ENV = [
  'STORAGE_DRIVER',
  'STORAGE_LOCAL_ROOT',
  'VEHICLE_MEDIA_BUCKET',
] as const;

/** AUT-4038: files at a workshop order, kept in the store the vehicle will share. */
describe('Workshop order documents (e2e, AUT-4038)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let storageRoot: string;
  let tenantId: string;
  let otherTenantId: string;
  let adminToken: string;
  let otherToken: string;
  let techToken: string;
  let accountingToken: string;
  let orderId: string;
  let customerId: string;
  const previousEnv = STORAGE_ENV.map(
    (key) => [key, process.env[key]] as const,
  );

  const api = () => request(app.getHttpServer());
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const documentsUrl = () => `/api/workshop/orders/${orderId}/documents`;
  const list = (token = adminToken) =>
    api().get(documentsUrl()).set(bearer(token));
  const upload = (
    bytes: Buffer,
    filename: string,
    token = adminToken,
    category?: string,
  ) => {
    const call = api().post(documentsUrl()).set(bearer(token));
    if (category) void call.field('category', category);
    return call.attach('file', bytes, filename);
  };
  const PDF = Buffer.from('%PDF-1.4 expert report');
  const png = () =>
    sharp({
      create: { width: 8, height: 8, channels: 3, background: '#c00' },
    })
      .png()
      .toBuffer();

  beforeAll(async () => {
    storageRoot = await mkdtemp(path.join(os.tmpdir(), 'aut-4038-'));
    process.env.STORAGE_DRIVER = 'local';
    process.env.STORAGE_LOCAL_ROOT = storageRoot;
    process.env.VEHICLE_MEDIA_BUCKET = 'e2e-vehicle-media';
    app = await createEstimateTestApp('e2e-aut-4038');
    base = app.get(PrismaService);
    const auth = app.get(AuthService);

    const tenant = await createTestTenant(base, 'aut-4038');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(base, tenantId);
    adminToken = createTestAuthToken(auth, tenant);
    const siteId = await resolveTestMainSiteId(base, tenantId);
    techToken = await createRoleBearer(app, base, tenant, siteId, 'TECH');
    accountingToken = await createRoleBearer(
      app,
      base,
      tenant,
      siteId,
      'ACCOUNTING',
    );
    const other = await createTestTenant(base, 'aut-4038-other');
    otherTenantId = other.tenantId;
    otherToken = createTestAuthToken(auth, other);

    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        type: 'PRIVATE',
        first_name: 'Dora',
        last_name: 'Kundin',
        email: 'aut-4038@example.com',
        address_street: 'Ringstraße 9',
        address_zip: '8020',
        address_city: 'Graz',
        address_country: 'AT',
      },
    });
    customerId = customer.id;
    ({ orderId } = await createOrderWithTask({
      app,
      prisma,
      headers: bearer(adminToken),
      tenantId,
      customerId: customer.id,
    }));
  });

  afterAll(async () => {
    for (const id of [tenantId, otherTenantId]) {
      if (id) await cleanupTestTenantGraph(base, id);
    }
    await teardownTestApp(app, base);
    await rm(storageRoot, { recursive: true, force: true });
    for (const [key, value] of previousEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('keeps a PDF and a picture with kind, person and time, and serves them', async () => {
    const report = await upload(
      PDF,
      'Gutachten Müller.pdf',
      adminToken,
      'REPORT',
    ).expect(201);
    expect(report.body).toMatchObject({
      category: 'REPORT',
      fileName: 'Gutachten Müller.pdf',
      mimeType: 'application/pdf',
      deletedAt: null,
    });
    expect(report.body.uploadedBy).toBeTruthy();

    const photo = await upload(await png(), 'schaden.png').expect(201);
    expect(photo.body).toMatchObject({
      category: 'PHOTO',
      fileName: 'schaden.jpg',
      mimeType: 'image/jpeg',
    });

    const listed = await list().expect(200);
    expect(listed.body.documents.map((d: { id: string }) => d.id)).toEqual([
      photo.body.id,
      report.body.id,
    ]);
    const content = await api()
      .get(`${documentsUrl()}/${report.body.id}/content`)
      .set(bearer(adminToken))
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(content.body).toEqual(PDF);

    const stored = await prisma.vehicleDocument.findFirstOrThrow({
      where: { id: report.body.id },
    });
    const order = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId },
    });
    expect(stored).toMatchObject({
      tenant_id: tenantId,
      vehicle_id: order.vehicle_id,
    });
    expect(stored.storage_key).toContain(
      `tenants/${tenantId}/vehicles/${order.vehicle_id}/media/`,
    );
  });

  it('changes the kind, deletes with person and time, and restores', async () => {
    const { body } = await upload(PDF, 'freigabe.pdf').expect(201);
    const url = `${documentsUrl()}/${body.id}`;
    const find = async () =>
      (await list().expect(200)).body.documents.find(
        (d: { id: string }) => d.id === body.id,
      );

    await api()
      .patch(url)
      .set(bearer(adminToken))
      .send({ category: 'INSURANCE' })
      .expect(204);
    await api().delete(url).set(bearer(adminToken)).expect(204);
    const deleted = await find();
    expect(deleted.category).toBe('INSURANCE');
    expect(deleted.deletedAt).toBeTruthy();
    expect(deleted.deletedBy).toBeTruthy();
    await api().get(`${url}/content`).set(bearer(adminToken)).expect(404);
    await api().delete(url).set(bearer(adminToken)).expect(404);

    await api().post(`${url}/restore`).set(bearer(adminToken)).expect(204);
    expect(await find()).toMatchObject({ deletedAt: null, deletedBy: null });
  });

  it('rejects a file over 20 MB with its code', async () => {
    const big = Buffer.alloc(20 * 1024 * 1024 + 1);
    big.write('%PDF-1.4');
    const res = await upload(big, 'gross.pdf').expect(413);
    expect(res.body.code).toBe('VEHICLE_DOCUMENT_TOO_LARGE');
  });

  it('takes the files along to a corrected vehicle, so deleting the old one loses nothing', async () => {
    const { orderId: moved } = await createOrderWithTask({
      app,
      prisma,
      headers: bearer(adminToken),
      tenantId,
      customerId,
    });
    const url = `/api/workshop/orders/${moved}/documents`;
    const { body } = await api()
      .post(url)
      .set(bearer(adminToken))
      .attach('file', PDF, 'gutachten.pdf')
      .expect(201);
    const before = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: moved },
    });
    const right = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'VW',
        model: 'Golf',
        year: 2021,
        vin: 'AUT4038RIGHTVEHICLE',
        customer_id: customerId,
      },
    });

    await api()
      .patch(`/api/workshop/orders/${moved}`)
      .set(bearer(adminToken))
      .send({ vehicleId: right.id })
      .expect(200);
    const stored = await prisma.vehicleDocument.findFirstOrThrow({
      where: { id: body.id },
    });
    expect(stored.vehicle_id).toBe(right.id);
    expect(stored.storage_key).toContain(`/vehicles/${right.id}/media/`);

    await api()
      .delete(`/api/vehicles/${before.vehicle_id}`)
      .set(bearer(adminToken))
      .expect(204);
    await api()
      .get(`${url}/${body.id}/content`)
      .set(bearer(adminToken))
      .expect(200);
  });

  it('lists and serves intake and task photos, but not the signature', async () => {
    const employee = await prisma.employee.create({
      data: { tenant_id: tenantId, name: 'Foto Mechanik', role: 'MECHANIC' },
    });
    const task = await prisma.workshopTask.findFirstOrThrow({
      where: { workshop_order_id: orderId },
    });
    const bytes = await png();
    const seed = async (
      purpose: WorkshopMediaPurpose,
      taskId: string | null,
    ) => {
      const key = `tenants/${tenantId}/orders/${orderId}/${purpose}-${taskId}.png`;
      await createObjectStorage().putObject({
        bucket: 'e2e-workshop-media',
        key,
        body: bytes,
        contentType: 'image/png',
      });
      return prisma.workshopMedia.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: orderId,
          workshop_task_id: taskId,
          uploaded_by_employee_id: employee.id,
          purpose,
          storage_bucket: 'e2e-workshop-media',
          storage_key: key,
          url_strategy: 'SIGNED',
          mime_type: 'image/png',
          size_bytes: bytes.length,
        },
      });
    };
    const intake = await seed('CHECK_IN', null);
    const work = await seed('GENERAL', task.id);
    const signature = await seed('CHECK_IN_SIGNATURE', null);
    const photoUrl = (id: string) =>
      `/api/workshop/orders/${orderId}/photos/${id}/content`;

    const listed = await list().expect(200);
    expect(listed.body.photos.map((p: { id: string }) => p.id).sort()).toEqual(
      [intake.id, work.id].sort(),
    );
    expect(listed.body.photos).toContainEqual(
      expect.objectContaining({
        id: work.id,
        source: 'TASK',
        taskTitle: 'Inspektion',
        uploadedBy: 'Foto Mechanik',
      }),
    );
    for (const { id } of [intake, work]) {
      const res = await api()
        .get(photoUrl(id))
        .set(bearer(adminToken))
        .expect(200);
      expect(res.headers['content-type']).toContain('image/png');
    }
    await api().get(photoUrl(signature.id)).set(bearer(adminToken)).expect(404);
    await api().get(photoUrl(intake.id)).set(bearer(otherToken)).expect(404);
    await api().get(photoUrl(intake.id)).set(bearer(techToken)).expect(403);
  });

  it('rejects other file types and a missing file with a code', async () => {
    const wrong = await upload(Buffer.from('plain text'), 'a.txt').expect(415);
    expect(wrong.body.code).toBe('VEHICLE_DOCUMENT_TYPE_UNSUPPORTED');
    const none = await api()
      .post(documentsUrl())
      .set(bearer(adminToken))
      .expect(400);
    expect(none.body.code).toBe('VEHICLE_DOCUMENT_FILE_REQUIRED');
  });

  it('hides the files of another tenant', async () => {
    const { body } = await upload(PDF, 'intern.pdf').expect(201);
    await list(otherToken).expect(404);
    await upload(PDF, 'x.pdf', otherToken).expect(404);
    await api()
      .get(`${documentsUrl()}/${body.id}/content`)
      .set(bearer(otherToken))
      .expect(404);
    await api()
      .delete(`${documentsUrl()}/${body.id}`)
      .set(bearer(otherToken))
      .expect(404);
  });

  it('refuses the mechanic everything and accounting every change', async () => {
    const { body } = await upload(PDF, 'rolle.pdf').expect(201);
    const url = `${documentsUrl()}/${body.id}`;
    await list(techToken).expect(403);
    await api().get(`${url}/content`).set(bearer(techToken)).expect(403);
    await api()
      .get(
        `${documentsUrl().replace('documents', 'photos')}/${body.id}/content`,
      )
      .set(bearer(techToken))
      .expect(403);
    await list(accountingToken).expect(200);
    for (const token of [techToken, accountingToken]) {
      await upload(PDF, 'no.pdf', token).expect(403);
      await api()
        .patch(url)
        .set(bearer(token))
        .send({ category: 'OTHER' })
        .expect(403);
      await api().delete(url).set(bearer(token)).expect(403);
      await api().post(`${url}/restore`).set(bearer(token)).expect(403);
    }
  });
});
