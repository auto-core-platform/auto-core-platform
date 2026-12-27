import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from './../src/common/index.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createSiteMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** AUT-3259: two people on the same draft bill. */
describe('PurchaseInvoice draft revision (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let other: TestTenantResult;
  let admin: string;
  let colleague: string;
  let stranger: string;
  let vendorId: string;
  let number = 0;
  const today = new Date().toISOString().slice(0, 10);

  const payload = (descriptions: string[], extra: object = {}) => ({
    vendorId,
    vendorInvoiceNumber: `REV-${number}`,
    invoiceDate: today,
    dueDate: today,
    items: descriptions.map((description) => ({
      description,
      quantity: 1,
      unitPrice: 10,
    })),
    ...extra,
  });

  const server = () => request(app.getHttpServer());

  const createDraft = async () => {
    number += 1;
    const { body } = await server()
      .post('/purchase-invoices')
      .set('Authorization', admin)
      .send(payload(['First']))
      .expect(201);
    return body as { id: string; draft_revision: number };
  };

  const save = (
    bearer: string,
    id: string,
    descriptions: string[],
    expectedRevision: number,
  ) =>
    server()
      .patch(`/purchase-invoices/${id}`)
      .set('Authorization', bearer)
      .send(payload(descriptions, { expectedRevision }));

  const stored = (id: string) =>
    server()
      .get(`/purchase-invoices/${id}`)
      .set('Authorization', admin)
      .expect(200);

  const descriptionsOf = (body: { lines: { description: string }[] }) =>
    body.lines.map((line) => line.description).sort();

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    basePrisma = app.get<PrismaService>(PrismaService);
    const authService = app.get(AuthService);

    tenant = await createTestTenant(basePrisma);
    other = await createTestTenant(basePrisma);
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    admin = `Bearer ${createTestAuthToken(authService, tenant)}`;
    stranger = `Bearer ${createTestAuthToken(authService, other)}`;
    const site = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
    });
    colleague = await createSiteMemberBearer(
      basePrisma,
      authService,
      tenant,
      'ADMIN',
      site.id,
    );
    await basePrisma.user.update({
      where: { firebaseUid: `e2e-admin-${tenant.tenantId}` },
      data: { firstName: 'Carla', lastName: 'Colleague' },
    });

    vendorId = (
      await prisma.vendor.create({
        data: { tenant_id: tenant.tenantId, name: 'Revision Vendor' },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma.purchaseInvoiceLine.deleteMany();
    await prisma.purchaseInvoice.deleteMany();
    await prisma.vendor.deleteMany();
    await cleanupTestTenantGraph(basePrisma, other.tenantId);
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  it('accepts consecutive saves that each send the returned revision', async () => {
    const draft = await createDraft();
    const first = await save(admin, draft.id, ['A'], 0).expect(200);
    expect(first.body.draft_revision).toBe(1);
    const second = await save(admin, draft.id, ['A', 'B'], 1).expect(200);
    expect(second.body.draft_revision).toBe(2);
  });

  it('rejects a save of an outdated state with 409 and keeps the other lines', async () => {
    const draft = await createDraft();
    await save(colleague, draft.id, ['First', 'Added by colleague'], 0).expect(
      200,
    );

    const { body } = await save(admin, draft.id, ['First'], 0).expect(409);

    expect(body.code).toBe('PURCHASE_INVOICE_STALE');
    expect(body).toMatchObject({ changedBy: 'Carla Colleague' });
    expect(Date.parse(body.changedAt)).not.toBeNaN();
    const after = await stored(draft.id);
    expect(descriptionsOf(after.body)).toEqual([
      'Added by colleague',
      'First',
    ]);
    expect(after.body.draft_revision).toBe(1);
  });

  it('answers a save after someone else posted with 409 ALREADY_POSTED and who', async () => {
    const draft = await createDraft();
    await server()
      .patch(`/purchase-invoices/${draft.id}/post`)
      .set('Authorization', colleague)
      .send({})
      .expect(200);

    const { body } = await save(admin, draft.id, ['Typed later'], 0).expect(
      409,
    );

    expect(body.code).toBe('PURCHASE_INVOICE_ALREADY_POSTED');
    expect(body).toMatchObject({ changedBy: 'Carla Colleague' });
    expect(descriptionsOf((await stored(draft.id)).body)).toEqual(['First']);
  });

  it('names who returned the draft, not who saved it last, after a return', async () => {
    const draft = await createDraft();
    await save(admin, draft.id, ['Mine'], 0).expect(200);
    await server()
      .post(`/purchase-invoices/${draft.id}/return-to-vendor`)
      .set('Authorization', colleague)
      .send({ reason: 'Wrong bill' })
      .expect(201);

    const { body } = await save(admin, draft.id, ['Typed later'], 1).expect(
      409,
    );

    expect(body.code).toBe('PURCHASE_INVOICE_STALE');
    expect(body).toMatchObject({ changedBy: 'Carla Colleague' });
    expect(descriptionsOf((await stored(draft.id)).body)).toEqual(['Mine']);
  });

  it('rejects removing a line based on an outdated state', async () => {
    const draft = await createDraft();
    const saved = await save(colleague, draft.id, ['First', 'Second'], 0).expect(
      200,
    );
    const lineId = saved.body.lines[0].id as string;

    const stale = await server()
      .delete(`/purchase-invoices/${draft.id}/lines/${lineId}`)
      .query({ expectedRevision: 0 })
      .set('Authorization', admin)
      .expect(409);
    expect(stale.body.code).toBe('PURCHASE_INVOICE_STALE');
    expect((await stored(draft.id)).body.lines).toHaveLength(2);

    const removed = await server()
      .delete(`/purchase-invoices/${draft.id}/lines/${lineId}`)
      .query({ expectedRevision: 1 })
      .set('Authorization', admin)
      .expect(200);
    expect(removed.body.draft_revision).toBe(2);
  });

  it('does not reveal a bill of another tenant through the revision check', async () => {
    const draft = await createDraft();
    const response = await save(stranger, draft.id, ['Foreign'], 0);

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).not.toBe(409);
    expect(descriptionsOf((await stored(draft.id)).body)).toEqual(['First']);
  });
});
