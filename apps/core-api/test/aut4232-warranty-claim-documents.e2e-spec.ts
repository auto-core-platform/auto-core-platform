import { randomUUID } from 'node:crypto';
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
const PHOTO_BUCKET = 'e2e-workshop-media';

const binary = (
  res: request.Response,
  done: (error: Error | null, body: Buffer) => void,
) => {
  const stream = res as unknown as NodeJS.ReadableStream;
  const chunks: Buffer[] = [];
  stream.on('data', (chunk: Buffer) => chunks.push(chunk));
  stream.on('end', () => done(null, Buffer.concat(chunks)));
};

/** AUT-4232: evidence and the manufacturer's answer at a Garantie/Kulanz claim. */
describe('Warranty claim documents (e2e, AUT-4232)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let storageRoot: string;
  let tenantId: string;
  let otherTenantId: string;
  let adminToken: string;
  let salesToken: string;
  let techToken: string;
  let accountingToken: string;
  let otherToken: string;
  let orderId: string;
  let otherOrderId: string;
  let photoId: string;
  let foreignPhotoId: string;
  const previousEnv = STORAGE_ENV.map(
    (key) => [key, process.env[key]] as const,
  );

  const api = () => request(app.getHttpServer());
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const claimsUrl = (order = orderId) =>
    `/api/workshop/orders/${order}/warranty-claims`;
  const documentsUrl = (claimId: string, order = orderId) =>
    `${claimsUrl(order)}/${claimId}/documents`;
  const PDF = Buffer.from('%PDF-1.4 diagnostic report');
  const png = () =>
    sharp({
      create: { width: 8, height: 8, channels: 3, background: '#c00' },
    })
      .png()
      .toBuffer();

  async function createClaim(): Promise<string> {
    const res = await api()
      .post(claimsUrl())
      .set(bearer(adminToken))
      .send({ type: 'KULANZ' })
      .expect(201);
    return res.body.id as string;
  }

  const upload = (claimId: string, bytes: Buffer, name: string) =>
    api()
      .post(documentsUrl(claimId))
      .set(bearer(adminToken))
      .attach('file', bytes, name);
  const attach = (claimId: string, mediaId: string) =>
    api()
      .post(`${documentsUrl(claimId)}/photos`)
      .set(bearer(adminToken))
      .send({ mediaId });
  const list = async (claimId: string, token = adminToken) =>
    (await api().get(documentsUrl(claimId)).set(bearer(token)).expect(200)).body
      .data as Array<{
      id: string;
      fileName: string;
      sourceMediaId: string | null;
      removable: boolean;
    }>;
  const setStatus = (claimId: string, data: Record<string, unknown>) =>
    prisma.warrantyClaim.updateMany({
      where: { id: claimId, tenant_id: tenantId },
      data,
    });
  const storedObject = (claimId: string) =>
    prisma.warrantyClaimDocument.findFirstOrThrow({
      where: { tenant_id: tenantId, warranty_claim_id: claimId },
      select: { storage_bucket: true, storage_key: true },
    });
  const objectExists = async (row: {
    storage_bucket: string;
    storage_key: string;
  }) =>
    (await createObjectStorage().getObject({
      bucket: row.storage_bucket,
      key: row.storage_key,
    })) !== null;

  async function seedPhoto(order: string): Promise<string> {
    const employee = await prisma.employee.create({
      data: {
        tenant_id: tenantId,
        name: 'Max Mechaniker',
        role: 'MECHANIC',
      },
    });
    const id = randomUUID();
    const key = `tenants/${tenantId}/workshop/${id}.png`;
    const body = await png();
    await createObjectStorage().putObject({
      bucket: PHOTO_BUCKET,
      key,
      body,
      contentType: 'image/png',
    });
    await prisma.workshopMedia.create({
      data: {
        id,
        tenant_id: tenantId,
        workshop_order_id: order,
        purpose: WorkshopMediaPurpose.GENERAL,
        uploaded_by_employee_id: employee.id,
        storage_bucket: PHOTO_BUCKET,
        storage_key: key,
        url_strategy: 'SIGNED',
        mime_type: 'image/png',
        size_bytes: body.length,
      },
    });
    return id;
  }

  beforeAll(async () => {
    storageRoot = await mkdtemp(path.join(os.tmpdir(), 'aut-4232-'));
    process.env.STORAGE_DRIVER = 'local';
    process.env.STORAGE_LOCAL_ROOT = storageRoot;
    process.env.VEHICLE_MEDIA_BUCKET = 'e2e-vehicle-media';
    app = await createEstimateTestApp('e2e-aut-4232');
    base = app.get(PrismaService);
    const auth = app.get(AuthService);

    const tenant = await createTestTenant(base, 'aut-4232');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(base, tenantId);
    adminToken = createTestAuthToken(auth, tenant);
    const siteId = await resolveTestMainSiteId(base, tenantId);
    const bearerFor = (role: 'SALES' | 'TECH' | 'ACCOUNTING') =>
      createRoleBearer(app, base, tenant, siteId, role);
    salesToken = await bearerFor('SALES');
    techToken = await bearerFor('TECH');
    accountingToken = await bearerFor('ACCOUNTING');
    const other = await createTestTenant(base, 'aut-4232-other');
    otherTenantId = other.tenantId;
    otherToken = createTestAuthToken(auth, other);

    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        type: 'PRIVATE',
        first_name: 'Dora',
        last_name: 'Kundin',
        email: 'aut-4232@example.com',
        address_street: 'Ringstraße 9',
        address_zip: '8020',
        address_city: 'Graz',
        address_country: 'AT',
      },
    });
    const order = () =>
      createOrderWithTask({
        app,
        prisma,
        headers: bearer(adminToken),
        tenantId,
        customerId: customer.id,
      });
    ({ orderId } = await order());
    ({ orderId: otherOrderId } = await order());
    await prisma.workshopOrder.updateMany({
      where: { id: { in: [orderId, otherOrderId] }, tenant_id: tenantId },
      data: { status: 'INTAKE' },
    });
    photoId = await seedPhoto(orderId);
    foreignPhotoId = await seedPhoto(otherOrderId);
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

  it('copies an order photo and keeps uploads, once per photo', async () => {
    const claimId = await createClaim();
    expect(await list(claimId)).toEqual([]);

    const first = await attach(claimId, photoId).expect(201);
    const again = await attach(claimId, photoId).expect(201);
    expect(again.body.id).toBe(first.body.id);
    await upload(claimId, PDF, 'Prüfprotokoll.pdf').expect(201);

    const files = await list(claimId, salesToken);
    expect(files.map((f) => [f.fileName, f.sourceMediaId])).toEqual([
      [`Foto-${photoId.slice(0, 8)}.jpg`, photoId],
      ['Prüfprotokoll.pdf', null],
    ]);

    const content = await api()
      .get(`${documentsUrl(claimId)}/${files[1].id}/content`)
      .set(bearer(adminToken))
      .buffer(true)
      .parse(binary)
      .expect(200);
    expect(content.body).toEqual(PDF);

    const zip = await api()
      .get(`${documentsUrl(claimId)}/archive`)
      .set(bearer(adminToken))
      .buffer(true)
      .parse(binary)
      .expect(200);
    expect(zip.headers['content-type']).toContain('application/zip');
    const text = (zip.body as Buffer).toString('latin1');
    expect(text.startsWith('PK\x03\x04')).toBe(true);
    expect(text).toContain('Pruefprotokoll.pdf');
    expect(text).toContain(`Foto-${photoId.slice(0, 8)}.jpg`);
    expect(text).toContain(PDF.toString('latin1'));

    const audits = await prisma.auditLog.findMany({
      where: { tenant_id: tenantId, entity_id: claimId, action: 'UPDATE' },
    });
    expect(audits).toHaveLength(2);
    expect(JSON.stringify(audits)).not.toContain('Prüfprotokoll');
  });

  it('refuses a wrong type, an oversized file and a photo of another order', async () => {
    const claimId = await createClaim();

    const wrong = await upload(claimId, Buffer.from('MZ binary'), 'x.pdf');
    expect(wrong.status).toBe(415);
    expect(wrong.body.code).toBe('VEHICLE_DOCUMENT_TYPE_UNSUPPORTED');

    const big = Buffer.alloc(20 * 1024 * 1024 + 1);
    big.write('%PDF-1.4');
    const tooBig = await upload(claimId, big, 'gross.pdf').expect(413);
    expect(tooBig.body.code).toBe('VEHICLE_DOCUMENT_TOO_LARGE');

    const foreign = await attach(claimId, foreignPhotoId).expect(404);
    expect(foreign.body.code).toBe('VEHICLE_DOCUMENT_NOT_FOUND');
    expect(await list(claimId)).toEqual([]);

    const empty = await api()
      .get(`${documentsUrl(claimId)}/archive`)
      .set(bearer(adminToken))
      .expect(404);
    expect(empty.body.code).toBe('WARRANTY_CLAIM_DOCUMENT_NOT_FOUND');
  });

  it('takes files after submission, keeps what was submitted and stops when closed', async () => {
    const claimId = await createClaim();
    const sent = await upload(claimId, PDF, 'foto.pdf').expect(201);
    await setStatus(claimId, {
      status: 'SUBMITTED_EXTERNALLY',
      submitted_at: new Date(),
    });

    const answer = await upload(claimId, PDF, 'antwort.pdf').expect(201);
    expect((await list(claimId)).map((f) => f.removable)).toEqual([
      false,
      true,
    ]);
    const locked = await api()
      .delete(`${documentsUrl(claimId)}/${sent.body.id}`)
      .set(bearer(adminToken))
      .expect(409);
    expect(locked.body.code).toBe('WARRANTY_CLAIM_DOCUMENT_LOCKED');
    await api()
      .delete(`${documentsUrl(claimId)}/${answer.body.id}`)
      .set(bearer(adminToken))
      .expect(204);

    await setStatus(claimId, { status: 'CLOSED', closed_at: new Date() });
    const closed = await upload(claimId, PDF, 'spaet.pdf').expect(409);
    expect(closed.body.code).toBe('WARRANTY_CLAIM_CLOSED');
    await api()
      .delete(`${documentsUrl(claimId)}/${sent.body.id}`)
      .set(bearer(adminToken))
      .expect(409);
    await attach(claimId, photoId).expect(409);
    expect(await list(claimId)).toHaveLength(1);
  });

  it('removes the stored object with the file and with a deleted draft', async () => {
    const claimId = await createClaim();
    const { body } = await upload(claimId, PDF, 'a.pdf').expect(201);
    const first = await storedObject(claimId);
    expect(first.storage_key).toContain(`media/warranty-claims/${claimId}/`);
    await api()
      .delete(`${documentsUrl(claimId)}/${body.id}`)
      .set(bearer(adminToken))
      .expect(204);
    expect(await objectExists(first)).toBe(false);

    await attach(claimId, photoId).expect(201);
    const second = await storedObject(claimId);
    expect(await objectExists(second)).toBe(true);
    await api()
      .delete(`${claimsUrl()}/${claimId}`)
      .set(bearer(adminToken))
      .expect(204);
    expect(await objectExists(second)).toBe(false);
    // The order photo itself stays.
    expect(
      await prisma.workshopMedia.findFirst({
        where: { id: photoId, tenant_id: tenantId },
      }),
    ).not.toBeNull();
  });

  it('is closed to technicians, accounting, other tenants and other orders', async () => {
    const claimId = await createClaim();
    const { body } = await upload(claimId, PDF, 'a.pdf').expect(201);
    const url = documentsUrl(claimId);
    // Built one at a time: supertest closes its server after each request.
    const calls = (token: string) => [
      () => api().get(url).set(bearer(token)),
      () => api().post(url).set(bearer(token)).attach('file', PDF, 'b.pdf'),
      () =>
        api()
          .post(`${url}/photos`)
          .set(bearer(token))
          .send({ mediaId: photoId }),
      () => api().get(`${url}/archive`).set(bearer(token)),
      () => api().get(`${url}/${body.id}/content`).set(bearer(token)),
      () => api().delete(`${url}/${body.id}`).set(bearer(token)),
    ];

    for (const token of [techToken, accountingToken]) {
      for (const call of calls(token)) {
        await call().expect(403);
      }
    }
    for (const call of calls(otherToken)) {
      await call().expect(404);
    }
    // The claim belongs to `orderId`, not to the other order of the same tenant.
    await api()
      .get(documentsUrl(claimId, otherOrderId))
      .set(bearer(adminToken))
      .expect(404);
    expect(await list(claimId)).toHaveLength(1);
  });

  it('takes no file beyond 50 per claim', async () => {
    const claimId = await createClaim();
    await prisma.warrantyClaimDocument.createMany({
      data: Array.from({ length: 50 }, (_, index) => ({
        tenant_id: tenantId,
        warranty_claim_id: claimId,
        file_name: `seed-${index}.pdf`,
        mime_type: 'application/pdf',
        size_bytes: 1,
        storage_bucket: 'e2e-vehicle-media',
        storage_key: `seed/${claimId}/${index}`,
      })),
    });

    const full = await upload(claimId, PDF, 'zu-viel.pdf').expect(409);
    expect(full.body.code).toBe('WARRANTY_CLAIM_DOCUMENT_LIMIT');
    await attach(claimId, photoId).expect(409);
    expect(await list(claimId)).toHaveLength(50);
  });

  // Last: it moves the order to another site.
  it('hides the files of an order of another site', async () => {
    const claimId = await createClaim();
    await upload(claimId, PDF, 'a.pdf').expect(201);
    const main = await prisma.site.findFirstOrThrow({
      where: {
        id: await resolveTestMainSiteId(base, tenantId),
        tenant_id: tenantId,
      },
    });
    const elsewhere = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: main.legal_entity_id,
        code: 'AUT4232',
        name: 'Zweiter Standort',
      },
    });
    await prisma.workshopOrder.updateMany({
      where: { id: orderId, tenant_id: tenantId },
      data: { site_id: elsewhere.id },
    });

    await api().get(documentsUrl(claimId)).set(bearer(salesToken)).expect(404);
    await api()
      .get(`${documentsUrl(claimId)}/archive`)
      .set(bearer(salesToken))
      .expect(404);
  });
});
