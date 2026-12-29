import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { INestApplication } from '@nestjs/common';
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

type Listed = {
  id: string;
  workshopOrderId: string | null;
  workshopOrderNumber: string | null;
  previousHolder: boolean;
};

/** AUT-3649: the vehicle file and its workshop orders show one store. */
describe('Vehicle documents (e2e, AUT-3649)', () => {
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
  let otherSiteToken: string;
  let orderId: string;
  let vehicleId: string;
  let customerId: string;
  const previousEnv = STORAGE_ENV.map(
    (key) => [key, process.env[key]] as const,
  );

  const api = () => request(app.getHttpServer());
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const vehicleUrl = () => `/api/vehicles/${vehicleId}/documents`;
  const orderUrl = () => `/api/workshop/orders/${orderId}/documents`;
  const list = async (url: string, token = adminToken) =>
    (await api().get(url).set(bearer(token)).expect(200)).body as {
      documents: Listed[];
      photos: Array<{ id: string; workshopOrderId: string }>;
    };
  const upload = async (url: string, filename = 'a.pdf', token = adminToken) =>
    (
      await api()
        .post(url)
        .set(bearer(token))
        .attach('file', PDF, filename)
        .expect(201)
    ).body as Listed;
  const byId = (documents: Listed[], id: string) =>
    documents.find((document) => document.id === id);
  const PDF = Buffer.from('%PDF-1.4 registration');

  const customer = (name: string) =>
    prisma.customer.create({
      data: {
        tenant_id: tenantId,
        type: 'PRIVATE',
        first_name: 'Vera',
        last_name: name,
        email: `aut-3649-${name.toLowerCase()}@example.com`,
        address_street: 'Ringstraße 9',
        address_zip: '8020',
        address_city: 'Graz',
        address_country: 'AT',
      },
    });

  beforeAll(async () => {
    storageRoot = await mkdtemp(path.join(os.tmpdir(), 'aut-3649-'));
    process.env.STORAGE_DRIVER = 'local';
    process.env.STORAGE_LOCAL_ROOT = storageRoot;
    process.env.VEHICLE_MEDIA_BUCKET = 'e2e-vehicle-media';
    app = await createEstimateTestApp('e2e-aut-3649');
    base = app.get(PrismaService);
    const auth = app.get(AuthService);

    const tenant = await createTestTenant(base, 'aut-3649');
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
    const main = await prisma.site.findFirstOrThrow({ where: { id: siteId } });
    const second = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: main.legal_entity_id,
        code: 'SECOND',
        name: 'Zweitstandort',
      },
    });
    otherSiteToken = await createRoleBearer(
      app,
      base,
      tenant,
      second.id,
      'SALES',
    );
    const other = await createTestTenant(base, 'aut-3649-other');
    otherTenantId = other.tenantId;
    otherToken = createTestAuthToken(auth, other);

    customerId = (await customer('Erstbesitz')).id;
    ({ orderId } = await createOrderWithTask({
      app,
      prisma,
      headers: bearer(adminToken),
      tenantId,
      customerId,
    }));
    vehicleId = (
      await prisma.workshopOrder.findFirstOrThrow({ where: { id: orderId } })
    ).vehicle_id;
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

  it('shows one store at the vehicle and at the order', async () => {
    const atVehicle = await upload(vehicleUrl(), 'zulassung.pdf');
    const atOrder = await upload(orderUrl(), 'gutachten.pdf');

    const vehicle = await list(vehicleUrl());
    expect(byId(vehicle.documents, atVehicle.id)).toMatchObject({
      workshopOrderId: null,
      previousHolder: false,
    });
    expect(byId(vehicle.documents, atOrder.id)).toMatchObject({
      workshopOrderId: orderId,
      workshopOrderNumber: expect.any(String),
    });
    const order = await list(orderUrl());
    expect(order.documents.map((document) => document.id).sort()).toEqual(
      [atVehicle.id, atOrder.id].sort(),
    );
    await api()
      .get(`${orderUrl()}/${atVehicle.id}/content`)
      .set(bearer(adminToken))
      .expect(200);
    // The order reads the vehicle's files; they are changed at the vehicle.
    await api()
      .delete(`${orderUrl()}/${atVehicle.id}`)
      .set(bearer(adminToken))
      .expect(404);
  });

  it('views, changes, deletes and restores at the vehicle', async () => {
    const { id } = await upload(vehicleUrl());
    const url = `${vehicleUrl()}/${id}`;
    const content = await api()
      .get(`${url}/content`)
      .set(bearer(adminToken))
      .expect(200);
    expect(content.headers['content-type']).toContain('application/pdf');
    await api()
      .patch(url)
      .set(bearer(adminToken))
      .send({ category: 'INSURANCE' })
      .expect(204);
    await api().delete(url).set(bearer(adminToken)).expect(204);
    await api().get(`${url}/content`).set(bearer(adminToken)).expect(404);
    await api().post(`${url}/restore`).set(bearer(adminToken)).expect(204);
    expect(byId((await list(vehicleUrl())).documents, id)).toMatchObject({
      category: 'INSURANCE',
      deletedAt: null,
    });
  });

  it('shows the photos of the orders with their order, without the signature', async () => {
    const employee = await prisma.employee.create({
      data: { tenant_id: tenantId, name: 'Foto Mechanik', role: 'MECHANIC' },
    });
    const bytes = Buffer.from('jpeg');
    const seed = async (purpose: 'CHECK_IN' | 'CHECK_IN_SIGNATURE') => {
      const key = `tenants/${tenantId}/orders/${orderId}/${purpose}.jpg`;
      await createObjectStorage().putObject({
        bucket: 'e2e-workshop-media',
        key,
        body: bytes,
        contentType: 'image/jpeg',
      });
      return prisma.workshopMedia.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: orderId,
          uploaded_by_employee_id: employee.id,
          purpose,
          storage_bucket: 'e2e-workshop-media',
          storage_key: key,
          url_strategy: 'SIGNED',
          mime_type: 'image/jpeg',
          size_bytes: bytes.length,
        },
      });
    };
    const damage = await seed('CHECK_IN');
    const signature = await seed('CHECK_IN_SIGNATURE');
    const photoUrl = (id: string) =>
      `/api/vehicles/${vehicleId}/workshop-photos/${id}/content`;

    expect((await list(vehicleUrl())).photos).toEqual([
      expect.objectContaining({ id: damage.id, workshopOrderId: orderId }),
    ]);
    await api().get(photoUrl(damage.id)).set(bearer(adminToken)).expect(200);
    await api().get(photoUrl(signature.id)).set(bearer(adminToken)).expect(404);
    await api()
      .get(photoUrl(damage.id))
      .set(bearer(otherSiteToken))
      .expect(404);
  });

  it("leaves out another site's order files, keeps the vehicle's", async () => {
    const atVehicle = await upload(vehicleUrl());
    const atOrder = await upload(orderUrl());

    const seen = await list(vehicleUrl(), otherSiteToken);

    expect(byId(seen.documents, atVehicle.id)).toBeDefined();
    expect(byId(seen.documents, atOrder.id)).toBeUndefined();
    expect(seen.photos).toEqual([]);
    await api()
      .get(`${vehicleUrl()}/${atOrder.id}/content`)
      .set(bearer(otherSiteToken))
      .expect(404);
    await api()
      .delete(`${vehicleUrl()}/${atOrder.id}`)
      .set(bearer(otherSiteToken))
      .expect(404);
  });

  it('marks the files added before a change of holder', async () => {
    const before = await upload(vehicleUrl(), 'alt.pdf');
    const next = await customer('Zweitbesitz');
    await api()
      .patch(`/api/vehicles/${vehicleId}`)
      .set(bearer(adminToken))
      .send({ customer_id: next.id })
      .expect(200);
    const after = await upload(vehicleUrl(), 'neu.pdf');

    for (const url of [vehicleUrl(), orderUrl()]) {
      const { documents } = await list(url);
      expect(byId(documents, before.id)?.previousHolder).toBe(true);
      expect(byId(documents, after.id)?.previousHolder).toBe(false);
    }
  });

  it('checks type and size and names the reason', async () => {
    const wrong = await api()
      .post(vehicleUrl())
      .set(bearer(adminToken))
      .attach('file', Buffer.from('plain text'), 'a.txt')
      .expect(415);
    expect(wrong.body.code).toBe('VEHICLE_DOCUMENT_TYPE_UNSUPPORTED');
    const big = Buffer.alloc(20 * 1024 * 1024 + 1);
    big.write('%PDF-1.4');
    const large = await api()
      .post(vehicleUrl())
      .set(bearer(adminToken))
      .attach('file', big, 'gross.pdf')
      .expect(413);
    expect(large.body.code).toBe('VEHICLE_DOCUMENT_TOO_LARGE');
  });

  it('hides the files of another tenant', async () => {
    const { id } = await upload(vehicleUrl());
    await api().get(vehicleUrl()).set(bearer(otherToken)).expect(404);
    await api()
      .post(vehicleUrl())
      .set(bearer(otherToken))
      .attach('file', PDF, 'x.pdf')
      .expect(404);
    await api()
      .get(`${vehicleUrl()}/${id}/content`)
      .set(bearer(otherToken))
      .expect(404);
    await api()
      .delete(`${vehicleUrl()}/${id}`)
      .set(bearer(otherToken))
      .expect(404);
  });

  it('refuses mechanic and accounting at the vehicle', async () => {
    const { id } = await upload(vehicleUrl());
    const url = `${vehicleUrl()}/${id}`;
    for (const token of [techToken, accountingToken]) {
      await api().get(vehicleUrl()).set(bearer(token)).expect(403);
      await api().get(`${url}/content`).set(bearer(token)).expect(403);
      await api()
        .get(`/api/vehicles/${vehicleId}/workshop-photos/${id}/content`)
        .set(bearer(token))
        .expect(403);
      await api()
        .post(vehicleUrl())
        .set(bearer(token))
        .attach('file', PDF, 'no.pdf')
        .expect(403);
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
