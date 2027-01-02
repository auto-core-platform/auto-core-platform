import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import {
  INestApplication,
  InternalServerErrorException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { AppModule } from '../src/app.module.js';
import {
  createGlobalValidationPipe,
  GlobalExceptionFilter,
} from '../src/common/index.js';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import { CloudTasksService } from '../src/common/services/cloud-tasks.service.js';
import { signPdfTaskPayload } from '../src/common/pdf/pdf-task-payload.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { WarrantyClaimPdfRenderer } from '../src/warranty-claim/warranty-claim-pdf.renderer.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  seedTestTenantMember,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { installTypst } from '../src/pdf-typst/typst-pdf.spec.support.js';
import { teardownTestApp } from './test-lifecycle.js';

type OrderFixture = {
  orderId: string;
  laborLineId: string;
  partLineId: string;
  cancelledPartLineId: string;
};

const MISSING_CLAIM_ID = '00000000-0000-4000-8000-000000000000';

function claimsPath(orderId: string, claimId?: string): string {
  const base = `/api/workshop/orders/${orderId}/warranty-claims`;
  return claimId ? `${base}/${claimId}` : base;
}

async function downloadClaimPdf(
  server: Parameters<typeof request>[0],
  orderId: string,
  claimId: string,
  token: string,
): Promise<Buffer> {
  const download = await request(server)
    .get(`${claimsPath(orderId, claimId)}/pdf`)
    .set('Authorization', `Bearer ${token}`)
    .buffer(true)
    .parse((response, callback) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => callback(null, Buffer.concat(chunks)));
    })
    .expect(200);

  return download.body as Buffer;
}

async function requestClaimPdf(
  server: Parameters<typeof request>[0],
  orderId: string,
  claimId: string,
  token: string,
): Promise<Buffer> {
  await request(server)
    .post(`${claimsPath(orderId, claimId)}/pdf`)
    .set('Authorization', `Bearer ${token}`)
    .expect(201);

  return downloadClaimPdf(server, orderId, claimId, token);
}

function uniqueSuffix(): string {
  return `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

/** Plain text of every page, read the same way the invoice render fixtures read theirs. */
async function readPdfText(pdfBytes: Buffer): Promise<string> {
  const loadingTask = getDocument({ data: new Uint8Array(pdfBytes) });
  const document = await loadingTask.promise;
  const pages = await Promise.all(
    Array.from({ length: document.numPages }, async (_, index) => {
      const page = await document.getPage(index + 1);
      const content = await page.getTextContent();
      return content.items
        .flatMap((item) => ('str' in item ? [item.str] : []))
        .join(' ');
    }),
  );
  await loadingTask.destroy();
  return pages.join(' ');
}

function createWarrantyClaimPdfStorageMock(bucket = 'test-invoice-pdf') {
  const objects = new Map<string, Buffer>();
  return {
    uploadPdf: async (params: { key: string; body: Buffer }) => {
      objects.set(params.key, params.body);
      return { bucket, key: params.key, etag: null };
    },
    getPdfStream: async (params: { bucket?: string; key: string }) => {
      const body = objects.get(params.key);
      if (!body) {
        throw new NotFoundException('PDF not found in storage');
      }
      return {
        bucket: params.bucket ?? bucket,
        key: params.key,
        stream: Readable.from(body),
        contentType: 'application/pdf',
        contentLength: body.length,
      };
    },
  };
}

describe('Warranty claims (AUT-464, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let authService: AuthService;
  let tenant: TestTenantResult;
  let prisma: PrismaService;
  let siteId: string;
  let adminUserId: string;
  let adminToken: string;
  const extraTenantIds: string[] = [];

  beforeAll(async () => {
    installTypst();
    process.env.INVOICE_PDF_BUCKET = 'test-invoice-pdf';
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PdfStorage)
      .useValue(createWarrantyClaimPdfStorageMock())
      .overrideProvider(CloudTasksService)
      .useValue({ isEnabled: () => false, enqueuePdfGeneration: jest.fn() })
      .compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    app.useGlobalFilters(new GlobalExceptionFilter());
    await app.init();

    basePrisma = app.get(PrismaService);
    authService = app.get(AuthService);
  });

  beforeEach(async () => {
    tenant = await createTestTenant(basePrisma, 'warranty-claims');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    adminToken = createTestAuthToken(authService, tenant);
    siteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);
    const admin = await basePrisma.user.findFirstOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
      select: { id: true },
    });
    adminUserId = admin.id;
  });

  afterEach(async () => {
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId).catch(
      () => undefined,
    );
    for (const tenantId of extraTenantIds.splice(0)) {
      await cleanupTestTenantGraph(basePrisma, tenantId).catch(() => undefined);
    }
  });

  afterAll(async () => {
    await teardownTestApp(app, basePrisma);
  });

  async function seedOrder(
    options: { status?: 'INTAKE' | 'SCHEDULED'; siteId?: string } = {},
  ): Promise<OrderFixture> {
    const suffix = uniqueSuffix();
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Demo',
        last_name: 'Kunde',
        type: 'PRIVATE',
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: customer.id,
        make: 'Demo',
        model: 'Roadster',
        year: 2021,
        vin: `DEMO${randomUUID().replace(/-/g, '').slice(0, 13)}`.toUpperCase(),
        plate: 'W-DEMO-1',
      },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: options.siteId ?? siteId,
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        order_number: `WO-AUT464-${suffix}`,
        status: options.status ?? 'INTAKE',
        odometer: 84210,
        fuel_level: 50,
      },
    });
    const task = await prisma.workshopTask.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_order_id: order.id,
        title: 'Kupplung prüfen',
      },
    });
    const laborLine = await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_task_id: task.id,
        type: 'LABOR',
        item_no: 'LAB-KUPPLUNG',
        description: 'Kupplung entlüften',
        quantity: 2.5,
        unit_price: 100,
      },
    });
    const partCatalogItem = await prisma.catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: `WARRANTY-PART-${Date.now()}`,
        name: 'Geberzylinder',
        cost_price: 500,
        retail_price: 1000,
      },
    });
    const partLine = await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_task_id: task.id,
        type: 'PART',
        item_no: 'A1234567',
        description: 'Geberzylinder',
        quantity: 1,
        unit_price: 1000,
        catalog_item_id: partCatalogItem.id,
        part_execution_status: 'PENDING_PICK',
      },
    });
    const cancelledCatalogItem = await prisma.catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: `WARRANTY-CANCEL-${Date.now()}`,
        name: 'Cancelled part',
        cost_price: 5,
        retail_price: 30,
      },
    });
    const cancelledPartLine = await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_task_id: task.id,
        type: 'PART',
        item_no: 'B7654321',
        description: 'Dichtsatz (storniert)',
        quantity: 1,
        unit_price: 30,
        catalog_item_id: cancelledCatalogItem.id,
        part_execution_status: 'CANCELLED',
      },
    });
    return {
      orderId: order.id,
      laborLineId: laborLine.id,
      partLineId: partLine.id,
      cancelledPartLineId: cancelledPartLine.id,
    };
  }

  /** A part line of an order that belongs to a different tenant. */
  async function seedForeignPartLine(): Promise<string> {
    const foreign = await createTestTenant(basePrisma, 'warranty-foreign');
    extraTenantIds.push(foreign.tenantId);
    const foreignPrisma = createTenantAwarePrisma(basePrisma, foreign.tenantId);
    const foreignSiteId = await resolveTestMainSiteId(
      basePrisma,
      foreign.tenantId,
    );
    const customer = await foreignPrisma.customer.create({
      data: {
        tenant_id: foreign.tenantId,
        first_name: 'Demo',
        last_name: 'Fremd',
        type: 'PRIVATE',
      },
    });
    const vehicle = await foreignPrisma.vehicle.create({
      data: {
        tenant_id: foreign.tenantId,
        customer_id: customer.id,
        make: 'Demo',
        model: 'Roadster',
        year: 2021,
        vin: `DEMO${randomUUID().replace(/-/g, '').slice(0, 13)}`.toUpperCase(),
        plate: 'W-FREMD-1',
      },
    });
    const order = await foreignPrisma.workshopOrder.create({
      data: {
        tenant_id: foreign.tenantId,
        site_id: foreignSiteId,
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        order_number: `WO-FREMD-${uniqueSuffix()}`,
        status: 'INTAKE',
        odometer: 1000,
        fuel_level: 50,
      },
    });
    const task = await foreignPrisma.workshopTask.create({
      data: {
        tenant_id: foreign.tenantId,
        workshop_order_id: order.id,
        title: 'Fremde Aufgabe',
      },
    });
    const line = await foreignPrisma.workshopTaskLineItem.create({
      data: {
        tenant_id: foreign.tenantId,
        workshop_task_id: task.id,
        type: 'PART',
        item_no: 'FREMD-1',
        description: 'Fremdteil',
        quantity: 1,
        unit_price: 10,
        part_execution_status: null,
      },
    });
    return line.id;
  }

  async function createMemberToken(
    role: 'OWNER' | 'SALES' | 'TECH' | 'ACCOUNTING',
  ): Promise<string> {
    const uid = `warranty-${role.toLowerCase()}-${uniqueSuffix()}`;
    const email = `${uid}@test.local`;
    const user = await basePrisma.user.create({
      data: { firebaseUid: uid, email },
    });
    await seedTestTenantMember(basePrisma, {
      tenantId: tenant.tenantId,
      userId: user.id,
      role,
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenant.tenantId,
        user_id: user.id,
        site_id: siteId,
        is_active: true,
      },
    });
    await basePrisma.user.update({
      where: { id: user.id },
      data: { active_site_id: siteId },
    });
    return authService.createTestToken({
      sub: uid,
      email,
      tenantId: tenant.tenantId,
      role,
    });
  }

  async function createClaim(
    orderId: string,
    body: Record<string, unknown> = {},
    token = adminToken,
  ): Promise<string> {
    const response = await request(app.getHttpServer())
      .post(claimsPath(orderId))
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'KULANZ', ...body })
      .expect(201);
    return response.body.id as string;
  }

  async function patchClaim(
    orderId: string,
    claimId: string,
    body: Record<string, unknown>,
    expectedStatus = 200,
  ) {
    return request(app.getHttpServer())
      .patch(claimsPath(orderId, claimId))
      .set('Authorization', `Bearer ${adminToken}`)
      .send(body)
      .expect(expectedStatus);
  }

  /**
   * Holds a row lock in its own transaction until the returned function is called. Saves that need the
   * row queue behind it, so a test can check that they really wait instead of relying on request timing.
   */
  async function holdRowLock(
    lock: (tx: Prisma.TransactionClient) => Promise<unknown>,
  ): Promise<() => Promise<void>> {
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let acquired!: () => void;
    const lockTaken = new Promise<void>((resolve) => {
      acquired = resolve;
    });
    const holder = basePrisma.$transaction(
      async (tx) => {
        await lock(tx);
        acquired();
        await released;
      },
      { timeout: 30_000 },
    );
    await Promise.race([lockTaken, holder]);
    return async () => {
      release();
      await holder;
    };
  }

  async function auditEntries(claimId: string) {
    return prisma.auditLog.findMany({
      where: {
        tenant_id: tenant.tenantId,
        entity_type: 'WarrantyClaim',
        entity_id: claimId,
      },
      orderBy: { occurred_at: 'asc' },
    });
  }

  async function updatedAtOf(claimId: string): Promise<Date | undefined> {
    const row = await prisma.warrantyClaim.findFirst({
      where: { id: claimId, tenant_id: tenant.tenantId },
      select: { updatedAt: true },
    });
    return row?.updatedAt;
  }

  const today = () => new Date().toISOString().slice(0, 10);

  function completeClaimBody(fixture: OrderFixture) {
    return {
      complaint: 'Kupplung rutscht bei Kaltstart',
      causeCorrection: 'Geberzylinder getauscht',
      claimedAmountNet: 1250,
      lineItemIds: [fixture.laborLineId, fixture.partLineId],
    };
  }

  describe('create and read', () => {
    it('creates a DRAFT claim with line snapshots and EUR amounts, and audits the creation', async () => {
      const fixture = await seedOrder();

      const response = await request(app.getHttpServer())
        .post(claimsPath(fixture.orderId))
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ type: 'KULANZ', ...completeClaimBody(fixture) })
        .expect(201);

      expect(response.body).toMatchObject({
        workshopOrderId: fixture.orderId,
        type: 'KULANZ',
        status: 'DRAFT',
        claimedAmountNet: '1250.00',
        linesNetAmount: '1250.00',
        submittedAt: null,
      });
      const lines = response.body.lines as Array<Record<string, string>>;
      expect(lines).toHaveLength(2);
      expect(
        lines.find((line) => line.itemNo === 'LAB-KUPPLUNG'),
      ).toMatchObject({
        lineType: 'LABOR',
        quantity: '2.500',
        unitPrice: '100.00',
        netAmount: '250.00',
      });
      expect(lines.find((line) => line.itemNo === 'A1234567')).toMatchObject({
        lineType: 'PART',
        netAmount: '1000.00',
      });

      const entries = await auditEntries(response.body.id as string);
      expect(entries.map((entry) => entry.action)).toEqual(['CREATE']);
      expect(entries[0]).toMatchObject({
        actor_role: 'ADMIN',
        actor_type: 'USER',
      });
      expect(entries[0].before).toBeNull();
      expect(entries[0].after).toMatchObject({
        id: response.body.id,
        status: 'DRAFT',
      });
    });

    it('lists the claims of one order and filters them by status', async () => {
      const fixture = await seedOrder();
      await createClaim(fixture.orderId, { type: 'GARANTIE' });
      const submittedId = await createClaim(
        fixture.orderId,
        completeClaimBody(fixture),
      );
      await patchClaim(fixture.orderId, submittedId, {
        status: 'SUBMITTED_EXTERNALLY',
      });

      const all = await request(app.getHttpServer())
        .get(claimsPath(fixture.orderId))
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(all.body.meta.total).toBe(2);
      expect(all.body.data).toHaveLength(2);

      const submitted = await request(app.getHttpServer())
        .get(claimsPath(fixture.orderId))
        .query({ status: 'SUBMITTED_EXTERNALLY' })
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(
        submitted.body.data.map((claim: { id: string }) => claim.id),
      ).toEqual([submittedId]);

      const drafts = await request(app.getHttpServer())
        .get(claimsPath(fixture.orderId))
        .query({ status: 'DRAFT,APPROVED' })
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(drafts.body.meta.total).toBe(1);

      await request(app.getHttpServer())
        .get(claimsPath(fixture.orderId))
        .query({ status: 'PAID' })
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(400);
    });

    it('returns 404 for a claim id that does not exist on the order', async () => {
      const fixture = await seedOrder();
      await request(app.getHttpServer())
        .get(claimsPath(fixture.orderId, MISSING_CLAIM_ID))
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(404);
    });

    it('refuses to file a claim on a SCHEDULED order', async () => {
      const fixture = await seedOrder({ status: 'SCHEDULED' });
      const response = await request(app.getHttpServer())
        .post(claimsPath(fixture.orderId))
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ type: 'GARANTIE' })
        .expect(422);
      expect(response.body.code).toBe('WARRANTY_CLAIM_ORDER_NOT_CHECKED_IN');
    });
  });

  describe('editing and status', () => {
    it('edits a DRAFT claim and records the change with its diff', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(fixture.orderId, { complaint: 'alt' });

      const updated = await patchClaim(fixture.orderId, claimId, {
        complaint: '  Neue Beschreibung  ',
        claimedAmountNet: 99.5,
      });
      expect(updated.body).toMatchObject({
        complaint: 'Neue Beschreibung',
        claimedAmountNet: '99.50',
      });

      const entries = await auditEntries(claimId);
      expect(entries.map((entry) => entry.action)).toEqual([
        'CREATE',
        'UPDATE',
      ]);
      expect(entries[1].diff).toMatchObject({
        complaint: { from: 'alt', to: 'Neue Beschreibung' },
        claimedAmountNet: { from: null, to: '99.50' },
      });
      expect(entries[1].before).toMatchObject({
        complaint: 'alt',
        claimedAmountNet: null,
      });
      expect(entries[1].after).toMatchObject({
        complaint: 'Neue Beschreibung',
        claimedAmountNet: '99.50',
      });
    });

    it('leaves updatedAt and the audit trail alone when a save changes nothing', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(fixture.orderId, { complaint: 'alt' });
      const before = await prisma.warrantyClaim.findFirst({
        where: { id: claimId, tenant_id: tenant.tenantId },
        select: { updatedAt: true },
      });

      const response = await patchClaim(fixture.orderId, claimId, {
        complaint: 'alt',
      });
      expect(response.body).toMatchObject({ complaint: 'alt' });

      const after = await prisma.warrantyClaim.findFirst({
        where: { id: claimId, tenant_id: tenant.tenantId },
        select: { updatedAt: true },
      });
      expect(after?.updatedAt).toEqual(before?.updatedAt);
      expect(
        (await auditEntries(claimId)).map((entry) => entry.action),
      ).toEqual(['CREATE']);
    });

    it('leaves updatedAt alone when the same lines in another order and the same reference are sent', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(fixture.orderId, {
        lineItemIds: [fixture.laborLineId, fixture.partLineId],
      });
      await patchClaim(fixture.orderId, claimId, {
        externalReference: 'OEM-1',
      });
      const before = await updatedAtOf(claimId);

      await patchClaim(fixture.orderId, claimId, {
        lineItemIds: [fixture.partLineId, fixture.laborLineId],
        externalReference: 'OEM-1',
      });

      expect(await updatedAtOf(claimId)).toEqual(before);
      expect(
        (await auditEntries(claimId)).map((entry) => entry.action),
      ).toEqual(['CREATE', 'UPDATE']);
    });

    it('will not submit a claim that is missing its complaint, amount or lines', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(fixture.orderId);

      const response = await patchClaim(
        fixture.orderId,
        claimId,
        { status: 'SUBMITTED_EXTERNALLY' },
        422,
      );
      expect(response.body).toMatchObject({
        code: 'WARRANTY_CLAIM_SUBMISSION_INCOMPLETE',
        message: expect.stringMatching(
          /complaint.*claimed amount.*affected line/,
        ),
      });
    });

    it('keeps the net amount of a very large line', async () => {
      const fixture = await seedOrder();
      await prisma.workshopTaskLineItem.update({
        where: { id: fixture.partLineId },
        data: { quantity: 100000, unit_price: 100000 },
      });
      const claimId = await createClaim(fixture.orderId, {
        lineItemIds: [fixture.partLineId],
      });

      const claim = await request(app.getHttpServer())
        .get(claimsPath(fixture.orderId, claimId))
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(claim.body.lines).toEqual([
        expect.objectContaining({
          workshopTaskLineItemId: fixture.partLineId,
          netAmount: '10000000000.00',
        }),
      ]);
    });

    it('names only the gaps that are left when a claim is missing its lines', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(fixture.orderId);
      await patchClaim(fixture.orderId, claimId, {
        complaint: 'Kupplung rutscht',
        claimedAmountNet: 250,
      });

      const response = await patchClaim(
        fixture.orderId,
        claimId,
        { status: 'SUBMITTED_EXTERNALLY' },
        422,
      );
      expect(response.body.message).toBe(
        'A claim needs at least one affected line before it can be submitted.',
      );
    });

    it('locks the content after submission but keeps the external reference editable', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(
        fixture.orderId,
        completeClaimBody(fixture),
      );

      const submitted = await patchClaim(fixture.orderId, claimId, {
        status: 'SUBMITTED_EXTERNALLY',
      });
      expect(submitted.body.status).toBe('SUBMITTED_EXTERNALLY');
      expect(submitted.body.submittedAt).toEqual(expect.any(String));

      const locked = await patchClaim(
        fixture.orderId,
        claimId,
        { complaint: 'Nachtrag' },
        409,
      );
      expect(locked.body.code).toBe('WARRANTY_CLAIM_LOCKED');

      // Re-sending unchanged content is not a change, so it is accepted.
      await patchClaim(fixture.orderId, claimId, {
        complaint: 'Kupplung rutscht bei Kaltstart',
      });

      const reference = await patchClaim(fixture.orderId, claimId, {
        externalReference: 'OEM-REF-77',
      });
      expect(reference.body.externalReference).toBe('OEM-REF-77');
    });

    it('requires a decision date to approve, and rejects impossible transitions', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(
        fixture.orderId,
        completeClaimBody(fixture),
      );
      await patchClaim(fixture.orderId, claimId, {
        status: 'SUBMITTED_EXTERNALLY',
      });

      const missingDate = await patchClaim(
        fixture.orderId,
        claimId,
        { status: 'APPROVED' },
        422,
      );
      expect(missingDate.body.code).toBe(
        'WARRANTY_CLAIM_DECISION_DATE_REQUIRED',
      );

      const impossibleDay = await patchClaim(
        fixture.orderId,
        claimId,
        { status: 'APPROVED', decisionDate: '2026-02-30' },
        422,
      );
      expect(impossibleDay.body.message).toContain('Invalid calendar day');

      const approved = await patchClaim(fixture.orderId, claimId, {
        status: 'APPROVED',
        decisionDate: '2026-10-10',
        decisionNote: 'Kulanz bewilligt, 80 % Anteil',
      });
      expect(approved.body).toMatchObject({
        status: 'APPROVED',
        decisionDate: '2026-10-10',
        decisionNote: 'Kulanz bewilligt, 80 % Anteil',
        decisionOutcome: 'APPROVED',
      });

      const backwards = await patchClaim(
        fixture.orderId,
        claimId,
        { status: 'SUBMITTED_EXTERNALLY' },
        409,
      );
      expect(backwards.body.code).toBe('WARRANTY_CLAIM_INVALID_TRANSITION');
    });

    it('records a partial approval with who bears the difference (AUT-4229)', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(fixture.orderId, {
        ...completeClaimBody(fixture),
        type: 'KULANZ',
        claimedAmountNet: 1200,
      });
      await patchClaim(fixture.orderId, claimId, {
        status: 'SUBMITTED_EXTERNALLY',
      });
      const approval = {
        status: 'APPROVED',
        decisionDate: today(),
        approvedAmountNet: 840,
      };
      for (const [body, code] of [
        [
          { ...approval, approvedAmountNet: 1200.01 },
          'WARRANTY_CLAIM_APPROVED_AMOUNT_INVALID',
        ],
        [
          { ...approval, approvedAmountNet: 0 },
          'WARRANTY_CLAIM_APPROVED_AMOUNT_INVALID',
        ],
        [
          { ...approval, differenceBearer: 'GOODWILL' },
          'WARRANTY_CLAIM_BEARER_INVALID',
        ],
      ] as const) {
        const refused = await patchClaim(fixture.orderId, claimId, body, 422);
        expect(refused.body.code).toBe(code);
      }

      const approved = await patchClaim(fixture.orderId, claimId, {
        ...approval,
        differenceBearer: 'CUSTOMER',
      });
      expect(approved.body).toMatchObject({
        claimedAmountNet: '1200.00',
        approvedAmountNet: '840.00',
        differenceBearer: 'CUSTOMER',
      });

      await patchClaim(fixture.orderId, claimId, { differenceBearer: null });
      const open = await patchClaim(
        fixture.orderId,
        claimId,
        { status: 'CLOSED' },
        422,
      );
      expect(open.body.code).toBe('WARRANTY_CLAIM_BEARER_REQUIRED');

      const closed = await patchClaim(fixture.orderId, claimId, {
        status: 'CLOSED',
        differenceBearer: 'CUSTOMER',
      });
      expect(closed.body.differenceBearer).toBe('CUSTOMER');
      const frozen = await patchClaim(
        fixture.orderId,
        claimId,
        { differenceBearer: 'INTERNAL' },
        409,
      );
      expect(frozen.body.code).toBe('WARRANTY_CLAIM_CLOSED');
    });

    it('drops the bearer when the whole amount is approved after all (AUT-4229)', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(fixture.orderId, {
        ...completeClaimBody(fixture),
        type: 'GARANTIE',
        claimedAmountNet: 1200,
      });
      await patchClaim(fixture.orderId, claimId, {
        status: 'SUBMITTED_EXTERNALLY',
      });
      await patchClaim(fixture.orderId, claimId, {
        status: 'APPROVED',
        decisionDate: today(),
        approvedAmountNet: 840,
        differenceBearer: 'GOODWILL',
      });

      const full = await patchClaim(fixture.orderId, claimId, {
        approvedAmountNet: 1200,
      });

      expect(full.body).toMatchObject({
        approvedAmountNet: '1200.00',
        differenceBearer: null,
      });
    });

    it('closes a claim, after which it is read-only, and audits every status change', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(
        fixture.orderId,
        completeClaimBody(fixture),
      );
      await patchClaim(fixture.orderId, claimId, {
        status: 'SUBMITTED_EXTERNALLY',
      });
      await patchClaim(fixture.orderId, claimId, {
        status: 'REJECTED',
        decisionDate: '2026-10-09',
      });

      const closed = await patchClaim(fixture.orderId, claimId, {
        status: 'CLOSED',
      });
      expect(closed.body.status).toBe('CLOSED');
      expect(closed.body.closedAt).toEqual(expect.any(String));
      // AUT-4204: the billing check still knows the decision of a closed claim.
      expect(closed.body.decisionOutcome).toBe('REJECTED');

      const frozen = await patchClaim(
        fixture.orderId,
        claimId,
        { externalReference: 'zu spät' },
        409,
      );
      expect(frozen.body.code).toBe('WARRANTY_CLAIM_CLOSED');

      const entries = await auditEntries(claimId);
      const statusChanges = entries
        .map(
          (entry) =>
            entry.diff as Record<string, { from: string; to: string }> | null,
        )
        .filter((diff): diff is Record<string, { from: string; to: string }> =>
          Boolean(diff?.status),
        )
        .map((diff) => `${diff.status.from}->${diff.status.to}`);
      expect(statusChanges).toEqual([
        'DRAFT->SUBMITTED_EXTERNALLY',
        'SUBMITTED_EXTERNALLY->REJECTED',
        'REJECTED->CLOSED',
      ]);
    });
  });

  describe('affected lines', () => {
    it('rejects a line from another workshop order', async () => {
      const fixture = await seedOrder();
      const other = await seedOrder();

      const response = await request(app.getHttpServer())
        .post(claimsPath(fixture.orderId))
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ type: 'KULANZ', lineItemIds: [other.partLineId] })
        .expect(422);
      expect(response.body.code).toBe('WARRANTY_CLAIM_LINE_NOT_ON_ORDER');
    });

    it('rejects a cancelled part line', async () => {
      const fixture = await seedOrder();
      const response = await request(app.getHttpServer())
        .post(claimsPath(fixture.orderId))
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ type: 'KULANZ', lineItemIds: [fixture.cancelledPartLineId] })
        .expect(422);
      expect(response.body.code).toBe('WARRANTY_CLAIM_LINE_CANCELLED');
    });

    it('keeps a line on one open claim at a time, and frees it when that claim is closed', async () => {
      const fixture = await seedOrder();
      const firstId = await createClaim(fixture.orderId, {
        lineItemIds: [fixture.partLineId],
      });

      const clash = await request(app.getHttpServer())
        .post(claimsPath(fixture.orderId))
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ type: 'GARANTIE', lineItemIds: [fixture.partLineId] })
        .expect(409);
      expect(clash.body.code).toBe('WARRANTY_CLAIM_LINE_ALREADY_CLAIMED');

      await patchClaim(fixture.orderId, firstId, { status: 'CLOSED' });

      await createClaim(fixture.orderId, {
        type: 'GARANTIE',
        lineItemIds: [fixture.partLineId],
      });
    });

    it('replaces the line set of a DRAFT claim and recalculates the total', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(fixture.orderId, {
        lineItemIds: [fixture.laborLineId, fixture.partLineId],
      });

      const replaced = await patchClaim(fixture.orderId, claimId, {
        lineItemIds: [fixture.partLineId],
      });
      expect(replaced.body.lines).toHaveLength(1);
      expect(replaced.body.linesNetAmount).toBe('1000.00');
    });

    it('refuses a null line set, which would otherwise clear every line of a DRAFT claim', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(fixture.orderId, {
        lineItemIds: [fixture.laborLineId, fixture.partLineId],
      });

      await patchClaim(fixture.orderId, claimId, { lineItemIds: null }, 400);
      await request(app.getHttpServer())
        .post(claimsPath(fixture.orderId))
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ type: 'KULANZ', lineItemIds: null })
        .expect(400);

      const kept = await request(app.getHttpServer())
        .get(claimsPath(fixture.orderId, claimId))
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(kept.body.lines).toHaveLength(2);
    });
  });

  describe('roles and isolation', () => {
    it('lets the workshop advisor (SALES) work claims, and keeps mechanics (TECH) out', async () => {
      const fixture = await seedOrder();
      const advisorToken = await createMemberToken('SALES');
      const mechanicToken = await createMemberToken('TECH');

      await request(app.getHttpServer())
        .post(claimsPath(fixture.orderId))
        .set('Authorization', `Bearer ${advisorToken}`)
        .send({ type: 'GARANTIE', complaint: 'Geräusch' })
        .expect(201);

      await request(app.getHttpServer())
        .get(claimsPath(fixture.orderId))
        .set('Authorization', `Bearer ${mechanicToken}`)
        .expect(403);
      await request(app.getHttpServer())
        .post(claimsPath(fixture.orderId))
        .set('Authorization', `Bearer ${mechanicToken}`)
        .send({ type: 'GARANTIE' })
        .expect(403);
    });

    it('does not expose claims of another tenant, not even by id', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(
        fixture.orderId,
        completeClaimBody(fixture),
      );

      const other = await createTestTenant(basePrisma, 'warranty-other');
      try {
        const otherToken = createTestAuthToken(authService, other);

        await request(app.getHttpServer())
          .get(claimsPath(fixture.orderId))
          .set('Authorization', `Bearer ${otherToken}`)
          .expect(404);
        await request(app.getHttpServer())
          .get(claimsPath(fixture.orderId, claimId))
          .set('Authorization', `Bearer ${otherToken}`)
          .expect(404);
        await request(app.getHttpServer())
          .patch(claimsPath(fixture.orderId, claimId))
          .set('Authorization', `Bearer ${otherToken}`)
          .send({ complaint: 'manipuliert' })
          .expect(404);
        await request(app.getHttpServer())
          .get(`${claimsPath(fixture.orderId, claimId)}/pdf`)
          .set('Authorization', `Bearer ${otherToken}`)
          .expect(404);

        const unchanged = await prisma.warrantyClaim.findFirstOrThrow({
          where: { id: claimId, tenant_id: tenant.tenantId },
          select: { complaint: true },
        });
        expect(unchanged.complaint).toBe('Kupplung rutscht bei Kaltstart');
      } finally {
        await cleanupTestTenantGraph(basePrisma, other.tenantId).catch(
          () => undefined,
        );
      }
    });

    it('hides claims of an order that belongs to another site of the same tenant', async () => {
      const legalEntity = await prisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId },
      });
      const westSite = await prisma.site.create({
        data: {
          tenant_id: tenant.tenantId,
          legal_entity_id: legalEntity.id,
          code: 'WEST',
          name: 'West site',
          timezone: 'Europe/Vienna',
          slot_minutes: 30,
          holiday_country_iso: 'AT',
        },
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenant.tenantId,
          user_id: adminUserId,
          site_id: westSite.id,
          is_active: true,
        },
      });
      const westOrder = await seedOrder({ siteId: westSite.id });

      await basePrisma.user.update({
        where: { id: adminUserId },
        data: { active_site_id: westSite.id },
      });
      const westClaimId = await createClaim(westOrder.orderId, {
        type: 'GARANTIE',
      });

      await basePrisma.user.update({
        where: { id: adminUserId },
        data: { active_site_id: siteId },
      });
      await request(app.getHttpServer())
        .get(claimsPath(westOrder.orderId, westClaimId))
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(404);
      await request(app.getHttpServer())
        .get(claimsPath(westOrder.orderId))
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(404);
      await request(app.getHttpServer())
        .patch(claimsPath(westOrder.orderId, westClaimId))
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ complaint: 'Nur aus dem Hauptstandort' })
        .expect(404);
      await request(app.getHttpServer())
        .post(claimsPath(westOrder.orderId))
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ type: 'GARANTIE' })
        .expect(404);
      await request(app.getHttpServer())
        .get(`${claimsPath(westOrder.orderId, westClaimId)}/pdf`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(404);

      await basePrisma.user.update({
        where: { id: adminUserId },
        data: { active_site_id: westSite.id },
      });
      const stored = await request(app.getHttpServer())
        .get(claimsPath(westOrder.orderId, westClaimId))
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(stored.body.complaint).toBeNull();
    });
  });

  describe('overview of all orders (AUT-4231)', () => {
    const overviewPath = '/api/workshop/warranty-claims';
    type Row = { id: string; siteName: string; orderNumber: string };

    // The days are only compared with each other, so they are counted from today.
    const inDays = (days: number) =>
      new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

    async function overview(query = '', token = adminToken) {
      const response = await request(app.getHttpServer())
        .get(`${overviewPath}${query}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      return response.body as {
        data: Row[];
        meta: { total: number; page: number; pageSize: number };
      };
    }

    async function claimOnNewOrder(patch: Record<string, unknown> = {}) {
      const { orderId } = await seedOrder();
      const claimId = await createClaim(orderId);
      if (Object.keys(patch).length > 0) {
        await patchClaim(orderId, claimId, patch);
      }
      return { orderId, claimId };
    }

    it('lists claims of three orders by their next deadline, those without one last, and filters by status', async () => {
      const none = await claimOnNewOrder();
      const later = await claimOnNewOrder({ submitByDate: inDays(20) });
      const sooner = await claimOnNewOrder({
        submitByDate: inDays(30),
        followUpDate: inDays(2),
      });

      const all = await overview();
      expect(all.data.map((row) => row.id)).toEqual([
        sooner.claimId,
        later.claimId,
        none.claimId,
      ]);
      expect(all.meta).toEqual({ total: 3, page: 1, pageSize: 50 });
      expect(all.data[0]).toMatchObject({
        workshopOrderId: sooner.orderId,
        vehicleName: 'Demo Roadster',
        vehiclePlate: 'W-DEMO-1',
        status: 'DRAFT',
        submitByDate: inDays(30),
        followUpDate: inDays(2),
      });

      const second = await overview('?page=2&pageSize=2');
      expect(second.data.map((row) => row.id)).toEqual([none.claimId]);
      expect(second.meta.total).toBe(3);

      await patchClaim(none.orderId, none.claimId, { status: 'CLOSED' });
      const drafts = await overview('?status=DRAFT');
      expect(drafts.data.map((row) => row.id)).toEqual([
        sooner.claimId,
        later.claimId,
      ]);
      const closed = await overview('?status=CLOSED');
      expect(closed.data.map((row) => row.id)).toEqual([none.claimId]);
      await request(app.getHttpServer())
        .get(`${overviewPath}?status=NOPE`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(400);
    });

    it('spans the own sites only, and never another tenant', async () => {
      const legalEntity = await prisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId },
      });
      const west = await prisma.site.create({
        data: {
          tenant_id: tenant.tenantId,
          legal_entity_id: legalEntity.id,
          code: 'WEST',
          name: 'West site',
          timezone: 'Europe/Vienna',
          slot_minutes: 30,
          holiday_country_iso: 'AT',
        },
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenant.tenantId,
          user_id: adminUserId,
          site_id: west.id,
          is_active: true,
        },
      });
      const westOrder = await seedOrder({ siteId: west.id });
      await basePrisma.user.update({
        where: { id: adminUserId },
        data: { active_site_id: west.id },
      });
      const westClaimId = await createClaim(westOrder.orderId);
      await basePrisma.user.update({
        where: { id: adminUserId },
        data: { active_site_id: siteId },
      });
      const mainClaim = await claimOnNewOrder();

      const admin = await overview();
      expect(admin.data.map((row) => row.id).sort()).toEqual(
        [westClaimId, mainClaim.claimId].sort(),
      );
      expect(admin.data.find((row) => row.id === westClaimId)).toMatchObject({
        siteName: 'West site',
        isActiveSite: false,
      });
      expect(
        admin.data.find((row) => row.id === mainClaim.claimId),
      ).toMatchObject({ isActiveSite: true });

      // The advisor is a member of the main site only.
      const advisorToken = await createMemberToken('SALES');
      const advisor = await overview('', advisorToken);
      expect(advisor.data.map((row) => row.id)).toEqual([mainClaim.claimId]);

      const other = await createTestTenant(basePrisma, 'warranty-overview');
      extraTenantIds.push(other.tenantId);
      const foreign = await overview(
        '',
        createTestAuthToken(authService, other),
      );
      expect(foreign.data).toEqual([]);
      expect(foreign.meta.total).toBe(0);
    });

    it.each(['TECH', 'ACCOUNTING'] as const)(
      'is closed to the %s role',
      async (role) => {
        await claimOnNewOrder();
        const token = await createMemberToken(role);
        await request(app.getHttpServer())
          .get(overviewPath)
          .set('Authorization', `Bearer ${token}`)
          .expect(403);
      },
    );

    it('keeps both days editable after submission, clears them with null and audits the change', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(
        fixture.orderId,
        completeClaimBody(fixture),
      );
      await patchClaim(fixture.orderId, claimId, {
        status: 'SUBMITTED_EXTERNALLY',
      });

      const submitByDate = inDays(10);
      const followUpDate = inDays(24);
      const saved = await patchClaim(fixture.orderId, claimId, {
        submitByDate,
        followUpDate,
      });
      expect(saved.body).toMatchObject({
        submitByDate,
        followUpDate,
      });
      const diff = (await auditEntries(claimId)).at(-1)?.diff;
      expect(diff).toMatchObject({
        followUpDate: { from: null, to: followUpDate },
      });

      const cleared = await patchClaim(fixture.orderId, claimId, {
        followUpDate: null,
      });
      expect(cleared.body).toMatchObject({
        submitByDate,
        followUpDate: null,
      });
      await patchClaim(
        fixture.orderId,
        claimId,
        { followUpDate: `${submitByDate.slice(0, 4)}-02-30` },
        422,
      );

      await patchClaim(fixture.orderId, claimId, { status: 'CLOSED' });
      await patchClaim(
        fixture.orderId,
        claimId,
        { followUpDate: inDays(40) },
        409,
      );
    });
  });

  describe('line sync, concurrency and task deletion', () => {
    it('keeps the snapshot of a line that stays on the claim when the line set changes', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(fixture.orderId, {
        lineItemIds: [fixture.partLineId],
      });
      await prisma.workshopTaskLineItem.updateMany({
        where: { id: fixture.partLineId },
        data: { unit_price: 1200 },
      });

      const response = await patchClaim(fixture.orderId, claimId, {
        lineItemIds: [fixture.partLineId, fixture.laborLineId],
      });

      const lines = response.body.lines as Array<Record<string, string>>;
      expect(
        lines.find(
          (line) => line.workshopTaskLineItemId === fixture.partLineId,
        ),
      ).toMatchObject({
        unitPrice: '1000.00',
        netAmount: '1000.00',
      });
      expect(
        lines.find(
          (line) => line.workshopTaskLineItemId === fixture.laborLineId,
        ),
      ).toMatchObject({
        netAmount: '250.00',
      });
    });

    it('audits a change of the line set as a diff of the lines', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(
        fixture.orderId,
        completeClaimBody(fixture),
      );

      await patchClaim(fixture.orderId, claimId, {
        lineItemIds: [fixture.partLineId],
      });

      const entries = await auditEntries(claimId);
      expect(entries.map((entry) => entry.action)).toEqual([
        'CREATE',
        'UPDATE',
      ]);
      expect(entries[1].diff).toHaveProperty('lines');
    });

    it('locks the line set once the claim is submitted', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(
        fixture.orderId,
        completeClaimBody(fixture),
      );
      await patchClaim(fixture.orderId, claimId, {
        status: 'SUBMITTED_EXTERNALLY',
      });

      const response = await patchClaim(
        fixture.orderId,
        claimId,
        { lineItemIds: [fixture.partLineId] },
        409,
      );
      expect(response.body.code).toBe('WARRANTY_CLAIM_LOCKED');
    });

    it('keeps a cancelled line that stays on the claim, but will not submit with it', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(fixture.orderId, {
        lineItemIds: [fixture.partLineId],
      });
      await prisma.workshopTaskLineItem.updateMany({
        where: { id: fixture.partLineId },
        data: { part_execution_status: 'CANCELLED' },
      });

      // Only added lines are checked, so the cancelled line does not block this save.
      await patchClaim(fixture.orderId, claimId, {
        complaint: 'Kupplung rutscht',
        claimedAmountNet: 1000,
        lineItemIds: [fixture.partLineId, fixture.laborLineId],
      });

      const response = await patchClaim(
        fixture.orderId,
        claimId,
        { status: 'SUBMITTED_EXTERNALLY' },
        422,
      );
      expect(response.body.code).toBe('WARRANTY_CLAIM_LINE_CANCELLED');
    });

    it('refuses a line from another tenant', async () => {
      const fixture = await seedOrder();
      const foreignLineId = await seedForeignPartLine();

      const response = await request(app.getHttpServer())
        .post(claimsPath(fixture.orderId))
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ type: 'KULANZ', lineItemIds: [foreignLineId] })
        .expect(422);
      expect(response.body.code).toBe('WARRANTY_CLAIM_LINE_NOT_ON_ORDER');
    });

    it('lets only one of two claims take a line when both are saved at the same time', async () => {
      const fixture = await seedOrder();
      const firstId = await createClaim(fixture.orderId);
      const secondId = await createClaim(fixture.orderId, { type: 'GARANTIE' });

      // Both saves need the line's row lock, so they wait on it until the test releases it.
      const releaseLine = await holdRowLock(
        (tx) =>
          tx.$queryRaw`SELECT id FROM workshop_task_line_items WHERE id = ${fixture.partLineId} FOR UPDATE`,
      );
      let answered = false;
      const outcomesReady = Promise.all([
        request(app.getHttpServer())
          .patch(claimsPath(fixture.orderId, firstId))
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ lineItemIds: [fixture.partLineId] }),
        request(app.getHttpServer())
          .patch(claimsPath(fixture.orderId, secondId))
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ lineItemIds: [fixture.partLineId] }),
      ]).then((outcomes) => {
        answered = true;
        return outcomes;
      });

      try {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        expect(answered).toBe(false);
      } finally {
        await releaseLine();
      }
      const outcomes = await outcomesReady;

      expect(outcomes.map((outcome) => outcome.status).sort()).toEqual([
        200, 409,
      ]);
      const refused = outcomes.find((outcome) => outcome.status === 409);
      expect(refused?.body.code).toBe('WARRANTY_CLAIM_LINE_ALREADY_CLAIMED');
    });

    it('keeps both fields when two saves of one claim run at the same time', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(fixture.orderId);

      // Both saves need the claim's row lock, so they wait on it until the test releases it.
      const releaseClaim = await holdRowLock(
        (tx) =>
          tx.$queryRaw`SELECT id FROM warranty_claims WHERE id = ${claimId} FOR UPDATE`,
      );
      let answered = false;
      const savesDone = Promise.all([
        patchClaim(fixture.orderId, claimId, { complaint: 'Nachricht A' }),
        patchClaim(fixture.orderId, claimId, { causeCorrection: 'Ursache B' }),
      ]).then(() => {
        answered = true;
      });

      try {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        expect(answered).toBe(false);
      } finally {
        await releaseClaim();
      }
      await savesDone;

      const stored = await request(app.getHttpServer())
        .get(claimsPath(fixture.orderId, claimId))
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(stored.body).toMatchObject({
        complaint: 'Nachricht A',
        causeCorrection: 'Ursache B',
      });
    });

    it('refuses the second of two saves of one text that start from the same state (AUT-4236)', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(fixture.orderId, { complaint: 'Alt' });

      const releaseClaim = await holdRowLock(
        (tx) =>
          tx.$queryRaw`SELECT id FROM warranty_claims WHERE id = ${claimId} FOR UPDATE`,
      );
      const save = (complaint: string) =>
        request(app.getHttpServer())
          .patch(claimsPath(fixture.orderId, claimId))
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ complaint, base: { complaint: 'Alt' } });
      const saves = Promise.all([save('Text A'), save('Text B')]);
      try {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      } finally {
        await releaseClaim();
      }
      const answers = await saves;

      expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
      const refused = answers.find((answer) => answer.status === 409);
      expect(refused?.body).toMatchObject({ code: 'WARRANTY_CLAIM_STALE' });
      const won = answers.find((answer) => answer.status === 200);
      const stored = await request(app.getHttpServer())
        .get(claimsPath(fixture.orderId, claimId))
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(stored.body.complaint).toBe(won?.body.complaint);
      expect(await auditEntries(claimId)).toHaveLength(2);

      await patchClaim(fixture.orderId, claimId, {
        causeCorrection: 'Ursache',
        base: { causeCorrection: null },
      });
    });

    it('answers a save made on a draft that was submitted meanwhile as outdated (AUT-4236)', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(
        fixture.orderId,
        completeClaimBody(fixture),
      );
      await patchClaim(fixture.orderId, claimId, {
        status: 'SUBMITTED_EXTERNALLY',
        base: { status: 'DRAFT' },
      });

      const refused = await patchClaim(
        fixture.orderId,
        claimId,
        { complaint: 'Zu spät', base: { status: 'DRAFT' } },
        409,
      );
      expect(refused.body).toMatchObject({ code: 'WARRANTY_CLAIM_STALE' });
    });

    it('refuses a submission of a text the advisor never saw (AUT-4236)', async () => {
      const fixture = await seedOrder();
      const body = completeClaimBody(fixture);
      const claimId = await createClaim(fixture.orderId, body);
      await patchClaim(fixture.orderId, claimId, { complaint: 'Neuer Text' });

      const refused = await patchClaim(
        fixture.orderId,
        claimId,
        {
          status: 'SUBMITTED_EXTERNALLY',
          base: { status: 'DRAFT', complaint: 'Alter Text' },
        },
        409,
      );
      expect(refused.body).toMatchObject({ code: 'WARRANTY_CLAIM_STALE' });
    });

    it('refuses to delete a task whose line is on a claim', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(fixture.orderId, {
        lineItemIds: [fixture.partLineId],
      });
      const line = await prisma.workshopTaskLineItem.findFirstOrThrow({
        where: { id: fixture.partLineId },
        select: { workshop_task_id: true },
      });

      const response = await request(app.getHttpServer())
        .delete(
          `/api/workshop/orders/${fixture.orderId}/tasks/${line.workshop_task_id}`,
        )
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(422);
      expect(response.body.message).toBe(
        'This operation cannot be completed because of a related record.',
      );

      const claim = await request(app.getHttpServer())
        .get(claimsPath(fixture.orderId, claimId))
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(claim.body.lines).toEqual([
        expect.objectContaining({ workshopTaskLineItemId: fixture.partLineId }),
      ]);
    });
  });

  describe('roles for changes', () => {
    it('lets an owner file and edit a claim', async () => {
      const fixture = await seedOrder();
      const ownerToken = await createMemberToken('OWNER');

      const created = await request(app.getHttpServer())
        .post(claimsPath(fixture.orderId))
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ type: 'GARANTIE' })
        .expect(201);

      await request(app.getHttpServer())
        .patch(claimsPath(fixture.orderId, created.body.id as string))
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ complaint: 'Eingetragen vom Inhaber' })
        .expect(200);
    });

    it('refuses a mechanic (TECH) to change a claim', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(fixture.orderId);
      const mechanicToken = await createMemberToken('TECH');

      await request(app.getHttpServer())
        .patch(claimsPath(fixture.orderId, claimId))
        .set('Authorization', `Bearer ${mechanicToken}`)
        .send({ complaint: 'nicht erlaubt' })
        .expect(403);
    });
  });

  describe('repeated create and draft deletion (AUT-4227)', () => {
    function postClaim(
      orderId: string,
      key: string,
      body: Record<string, unknown>,
    ) {
      return request(app.getHttpServer())
        .post(claimsPath(orderId))
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Idempotency-Key', key)
        .send(body);
    }

    function deleteClaim(orderId: string, claimId: string, token = adminToken) {
      return request(app.getHttpServer())
        .delete(claimsPath(orderId, claimId))
        .set('Authorization', `Bearer ${token}`);
    }

    function claimCount(orderId: string) {
      return prisma.warrantyClaim.count({
        where: { tenant_id: tenant.tenantId, workshop_order_id: orderId },
      });
    }

    it('creates one claim when the same key is sent again', async () => {
      const fixture = await seedOrder();
      const key = randomUUID();
      const body = { type: 'GARANTIE', complaint: 'Geräusch' };

      const first = await postClaim(fixture.orderId, key, body).expect(201);
      const second = await postClaim(fixture.orderId, key, body).expect(201);

      expect(second.body.id).toBe(first.body.id);
      expect(await claimCount(fixture.orderId)).toBe(1);
    });

    it('creates one claim when two requests with the same key run at the same time', async () => {
      const fixture = await seedOrder();
      const key = randomUUID();
      const body = { type: 'GARANTIE', complaint: 'Geräusch' };

      const responses = await Promise.all([
        postClaim(fixture.orderId, key, body),
        postClaim(fixture.orderId, key, body),
      ]);

      for (const response of responses) {
        expect([201, 409]).toContain(response.status);
        if (response.status === 409) {
          expect(response.body.code).toBe('IDEMPOTENCY_KEY_IN_PROGRESS');
        }
      }
      expect(await claimCount(fixture.orderId)).toBe(1);
    });

    it('refuses a key that was used with another body', async () => {
      const fixture = await seedOrder();
      const key = randomUUID();
      await postClaim(fixture.orderId, key, { type: 'GARANTIE' }).expect(201);

      const response = await postClaim(fixture.orderId, key, {
        type: 'KULANZ',
      }).expect(422);

      expect(response.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
      expect(await claimCount(fixture.orderId)).toBe(1);
    });

    it('deletes a never submitted draft with its lines and records it in the audit log', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(
        fixture.orderId,
        completeClaimBody(fixture),
      );
      const advisorToken = await createMemberToken('SALES');

      await deleteClaim(fixture.orderId, claimId, advisorToken).expect(204);

      expect(await claimCount(fixture.orderId)).toBe(0);
      expect(
        await prisma.warrantyClaimLine.count({
          where: { tenant_id: tenant.tenantId, warranty_claim_id: claimId },
        }),
      ).toBe(0);
      const entries = await auditEntries(claimId);
      expect(entries.map((entry) => entry.action)).toEqual([
        'CREATE',
        'DELETE',
      ]);
      expect(entries[1].before).toMatchObject({ id: claimId, status: 'DRAFT' });
      await deleteClaim(fixture.orderId, claimId).expect(404);
    });

    it('keeps a claim that was submitted or closed', async () => {
      const fixture = await seedOrder();
      const submittedId = await createClaim(
        fixture.orderId,
        completeClaimBody(fixture),
      );
      await patchClaim(fixture.orderId, submittedId, {
        status: 'SUBMITTED_EXTERNALLY',
      });
      const closedId = await createClaim(fixture.orderId);
      await patchClaim(fixture.orderId, closedId, { status: 'CLOSED' });

      for (const claimId of [submittedId, closedId]) {
        const response = await deleteClaim(fixture.orderId, claimId).expect(
          409,
        );
        expect(response.body.code).toBe('WARRANTY_CLAIM_NOT_DELETABLE');
      }
      expect(await claimCount(fixture.orderId)).toBe(2);
    });

    it('keeps a draft that a task is assigned to', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(fixture.orderId);
      await prisma.workshopTask.updateMany({
        where: {
          tenant_id: tenant.tenantId,
          workshop_order_id: fixture.orderId,
        },
        data: { warranty_claim_id: claimId },
      });

      const response = await deleteClaim(fixture.orderId, claimId).expect(409);

      expect(response.body.code).toBe('WARRANTY_CLAIM_IN_USE');
      expect(await claimCount(fixture.orderId)).toBe(1);
    });

    it('refuses deletion by a mechanic and by another tenant', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(fixture.orderId);
      const mechanicToken = await createMemberToken('TECH');
      const other = await createTestTenant(basePrisma, 'warranty-delete-other');
      extraTenantIds.push(other.tenantId);

      await deleteClaim(fixture.orderId, claimId, mechanicToken).expect(403);
      await deleteClaim(
        fixture.orderId,
        claimId,
        createTestAuthToken(authService, other),
      ).expect(404);
      expect(await claimCount(fixture.orderId)).toBe(1);
    });
  });

  describe('after the decision (AUT-4234)', () => {
    async function decidedClaim(
      fixture: OrderFixture,
      decision: Record<string, unknown> = { status: 'REJECTED' },
    ): Promise<string> {
      const claimId = await createClaim(fixture.orderId, {
        type: 'GARANTIE',
        ...completeClaimBody(fixture),
      });
      await patchClaim(fixture.orderId, claimId, {
        status: 'SUBMITTED_EXTERNALLY',
        externalReference: 'OEM-1',
      });
      await patchClaim(fixture.orderId, claimId, {
        decisionDate: today(),
        decisionNote: 'Frist abgelaufen',
        ...decision,
      });
      return claimId;
    }

    function refile(
      orderId: string,
      claimId: string,
      token = adminToken,
      type = 'KULANZ',
    ) {
      return request(app.getHttpServer())
        .post(`${claimsPath(orderId, claimId)}/refile`)
        .set('Authorization', `Bearer ${token}`)
        .send({ type });
    }

    function revert(orderId: string, claimId: string, token = adminToken) {
      return request(app.getHttpServer())
        .post(`${claimsPath(orderId, claimId)}/revert-decision`)
        .set('Authorization', `Bearer ${token}`);
    }

    async function claimRows(orderId: string) {
      return prisma.warrantyClaim.findMany({
        where: { tenant_id: tenant.tenantId, workshop_order_id: orderId },
        include: { lines: true },
        orderBy: { createdAt: 'asc' },
      });
    }

    async function seedInvoice(
      fixture: OrderFixture,
      overrides: {
        status?: 'DRAFT' | 'FINALIZED';
        fully_credited_at?: Date;
      } = {},
    ): Promise<void> {
      const order = await prisma.workshopOrder.findFirstOrThrow({
        where: { id: fixture.orderId, tenant_id: tenant.tenantId },
        select: { customer_id: true },
      });
      const invoice = await prisma.invoice.create({
        data: {
          tenant_id: tenant.tenantId,
          customer_id: order.customer_id as string,
          site_id: siteId,
          workshop_order_id: fixture.orderId,
          invoice_number: `RE-AUT4234-${uniqueSuffix()}`,
          status: 'FINALIZED',
          due_date: new Date(),
          total_net: 250,
          total_tax: 50,
          total_gross: 300,
          ...overrides,
        },
      });
      await prisma.invoiceItem.create({
        data: {
          tenant_id: tenant.tenantId,
          invoice_id: invoice.id,
          workshop_task_line_item_id: fixture.laborLineId,
          description: 'Kupplung entlüften',
          quantity: 2.5,
          unit_price: 100,
          tax_rate: 20,
        },
      });
    }

    it('files a rejected claim again as a linked goodwill draft and closes the old one', async () => {
      const fixture = await seedOrder();
      const claimId = await decidedClaim(fixture);
      const brandFields = {
        claim_data: { damageCode: '4711' },
        causing_part_line_item_id: fixture.partLineId,
        main_labour_line_item_id: fixture.laborLineId,
      };
      await prisma.warrantyClaim.updateMany({
        where: { id: claimId, tenant_id: tenant.tenantId },
        data: brandFields,
      });

      const response = await refile(fixture.orderId, claimId).expect(201);

      expect(
        await prisma.warrantyClaim.findFirstOrThrow({
          where: { id: response.body.id, tenant_id: tenant.tenantId },
        }),
      ).toMatchObject(brandFields);
      expect(response.body).toMatchObject({
        type: 'KULANZ',
        status: 'DRAFT',
        refiledFromClaimId: claimId,
        complaint: 'Kupplung rutscht bei Kaltstart',
        causeCorrection: 'Geberzylinder getauscht',
        claimedAmountNet: '1250.00',
        linesNetAmount: '1250.00',
        externalReference: null,
        decisionDate: null,
        decisionNote: null,
        decisionOutcome: null,
        submittedAt: null,
      });
      expect(
        response.body.lines.map(
          (line: { workshopTaskLineItemId: string }) =>
            line.workshopTaskLineItemId,
        ),
      ).toEqual(
        expect.arrayContaining([fixture.laborLineId, fixture.partLineId]),
      );
      expect(response.body.lines).toHaveLength(2);
      const [old] = await claimRows(fixture.orderId);
      expect(old.status).toBe('CLOSED');
      expect(old.decision_outcome).toBe('REJECTED');
      expect(old.closed_at).toBeInstanceOf(Date);

      const oldEntries = await auditEntries(claimId);
      expect(oldEntries.at(-1)?.diff).toMatchObject({
        status: { from: 'REJECTED', to: 'CLOSED' },
      });
      const copyEntries = await auditEntries(response.body.id as string);
      expect(copyEntries.map((entry) => entry.action)).toEqual(['CREATE']);
    });

    it('reopens the rejected claim when its re-filed draft is deleted', async () => {
      const fixture = await seedOrder();
      const claimId = await decidedClaim(fixture);
      const copyId = (await refile(fixture.orderId, claimId).expect(201)).body
        .id as string;

      await request(app.getHttpServer())
        .delete(claimsPath(fixture.orderId, copyId))
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(204);

      const [old] = await claimRows(fixture.orderId);
      expect(old.status).toBe('REJECTED');
      expect(old.closed_at).toBeNull();
      expect((await auditEntries(claimId)).at(-1)?.diff).toMatchObject({
        status: { from: 'CLOSED', to: 'REJECTED' },
      });
      await refile(fixture.orderId, claimId).expect(201);
    });

    it('keeps the claim closed when its lines moved on before the draft was deleted', async () => {
      const fixture = await seedOrder();
      const claimId = await decidedClaim(fixture);
      const copyId = (await refile(fixture.orderId, claimId).expect(201)).body
        .id as string;
      await patchClaim(fixture.orderId, copyId, { lineItemIds: [] });
      await createClaim(fixture.orderId, completeClaimBody(fixture));

      await request(app.getHttpServer())
        .delete(claimsPath(fixture.orderId, copyId))
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(204);

      const old = await prisma.warrantyClaim.findFirstOrThrow({
        where: { id: claimId, tenant_id: tenant.tenantId },
      });
      expect(old.status).toBe('CLOSED');
    });

    it('keeps the claim closed when its lines were settled on a later claim', async () => {
      const fixture = await seedOrder();
      const claimId = await decidedClaim(fixture);
      const copyId = (await refile(fixture.orderId, claimId).expect(201)).body
        .id as string;
      await patchClaim(fixture.orderId, copyId, { lineItemIds: [] });
      const laterId = await decidedClaim(fixture);
      await patchClaim(fixture.orderId, laterId, { status: 'CLOSED' });

      await request(app.getHttpServer())
        .delete(claimsPath(fixture.orderId, copyId))
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(204);

      const old = await prisma.warrantyClaim.findFirstOrThrow({
        where: { id: claimId, tenant_id: tenant.tenantId },
      });
      expect(old.status).toBe('CLOSED');
    });

    it('files only a rejected claim again', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(
        fixture.orderId,
        completeClaimBody(fixture),
      );

      const response = await refile(fixture.orderId, claimId).expect(409);

      expect(response.body.code).toBe('WARRANTY_CLAIM_INVALID_TRANSITION');
      expect(await claimRows(fixture.orderId)).toHaveLength(1);
    });

    it('leaves the rejected claim open when the copy cannot be created', async () => {
      const fixture = await seedOrder();
      const claimId = await decidedClaim(fixture);
      // Takes the one place a copy of this claim may have, so the insert of the copy fails.
      await prisma.warrantyClaim.create({
        data: {
          tenant_id: tenant.tenantId,
          workshop_order_id: fixture.orderId,
          type: 'KULANZ',
          status: 'CLOSED',
          refiled_from_claim_id: claimId,
        },
      });
      const auditBefore = (await auditEntries(claimId)).length;

      const response = await refile(fixture.orderId, claimId);

      expect(response.status).toBeGreaterThanOrEqual(400);
      const old = await prisma.warrantyClaim.findFirstOrThrow({
        where: { id: claimId, tenant_id: tenant.tenantId },
      });
      expect(old.status).toBe('REJECTED');
      expect(old.closed_at).toBeNull();
      expect(await auditEntries(claimId)).toHaveLength(auditBefore);
    });

    describe('with files at the claim', () => {
      const STORAGE_ENV = [
        'STORAGE_DRIVER',
        'STORAGE_LOCAL_ROOT',
        'VEHICLE_MEDIA_BUCKET',
      ] as const;
      const previousEnv = STORAGE_ENV.map(
        (key) => [key, process.env[key]] as const,
      );
      const REPORT = Buffer.from('%PDF-1.4 diagnostic report');
      let storageRoot: string;

      beforeAll(async () => {
        storageRoot = await mkdtemp(path.join(os.tmpdir(), 'aut-4234-'));
        process.env.STORAGE_DRIVER = 'local';
        process.env.STORAGE_LOCAL_ROOT = storageRoot;
        process.env.VEHICLE_MEDIA_BUCKET = 'e2e-vehicle-media';
      });

      afterAll(async () => {
        for (const [key, value] of previousEnv) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
        await rm(storageRoot, { recursive: true, force: true });
      });

      const documentsPath = (orderId: string, claimId: string) =>
        `${claimsPath(orderId, claimId)}/documents`;

      async function uploadReport(orderId: string, claimId: string) {
        await request(app.getHttpServer())
          .post(documentsPath(orderId, claimId))
          .set('Authorization', `Bearer ${adminToken}`)
          .attach('file', REPORT, 'befund.pdf')
          .expect(201);
      }

      async function documents(orderId: string, claimId: string) {
        const response = await request(app.getHttpServer())
          .get(documentsPath(orderId, claimId))
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        return response.body.data as Array<{ id: string; fileName: string }>;
      }

      const storedFiles = async () =>
        (
          await readdir(storageRoot, { recursive: true, withFileTypes: true })
        ).filter((entry) => entry.isFile() && entry.name.includes('.pdf'))
          .length;

      it('gives the copy its own files, which outlive deleting the copy', async () => {
        const fixture = await seedOrder();
        const claimId = await decidedClaim(fixture);
        await uploadReport(fixture.orderId, claimId);
        const [original] = await documents(fixture.orderId, claimId);

        const copyId = (await refile(fixture.orderId, claimId).expect(201)).body
          .id as string;

        const copied = await documents(fixture.orderId, copyId);
        expect(copied).toEqual([
          expect.objectContaining({ fileName: 'befund.pdf', removable: true }),
        ]);
        expect(copied[0].id).not.toBe(original.id);
        await request(app.getHttpServer())
          .delete(claimsPath(fixture.orderId, copyId))
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(204);
        await request(app.getHttpServer())
          .get(
            `${documentsPath(fixture.orderId, claimId)}/${original.id}/content`,
          )
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
      });

      it('removes the copied files again when the copy cannot be created', async () => {
        const fixture = await seedOrder();
        const claimId = await decidedClaim(fixture);
        await uploadReport(fixture.orderId, claimId);
        await prisma.warrantyClaim.create({
          data: {
            tenant_id: tenant.tenantId,
            workshop_order_id: fixture.orderId,
            type: 'KULANZ',
            status: 'CLOSED',
            refiled_from_claim_id: claimId,
          },
        });
        const before = await storedFiles();

        const response = await refile(fixture.orderId, claimId);

        expect(response.status).toBeGreaterThanOrEqual(400);
        expect(await storedFiles()).toBe(before);
      });
    });

    it('creates one copy when a claim is filed again twice at the same time', async () => {
      const fixture = await seedOrder();
      const claimId = await decidedClaim(fixture);

      const responses = await Promise.all([
        refile(fixture.orderId, claimId),
        refile(fixture.orderId, claimId),
      ]);

      expect(responses.map((response) => response.status).sort()).toEqual([
        201, 409,
      ]);
      expect(await claimRows(fixture.orderId)).toHaveLength(2);
    });

    it('takes an approval back to submitted and records it in the audit log', async () => {
      const fixture = await seedOrder();
      const claimId = await decidedClaim(fixture, {
        status: 'APPROVED',
        approvedAmountNet: 1000,
        differenceBearer: 'CUSTOMER',
      });

      const response = await revert(fixture.orderId, claimId).expect(200);

      expect(response.body).toMatchObject({
        status: 'SUBMITTED_EXTERNALLY',
        externalReference: 'OEM-1',
        decisionDate: null,
        decisionNote: null,
        decisionOutcome: null,
        approvedAmountNet: null,
        differenceBearer: null,
      });
      expect(response.body.submittedAt).toEqual(expect.any(String));
      const entries = await auditEntries(claimId);
      expect(entries.at(-1)?.diff).toMatchObject({
        status: { from: 'APPROVED', to: 'SUBMITTED_EXTERNALLY' },
        approvedAmountNet: { from: '1000.00', to: null },
      });
    });

    it('takes a rejection back while its lines are only on a draft or a fully credited invoice', async () => {
      const fixture = await seedOrder();
      const claimId = await decidedClaim(fixture);
      await seedInvoice(fixture, { status: 'DRAFT' });
      await seedInvoice(fixture, { fully_credited_at: new Date() });

      const response = await revert(fixture.orderId, claimId).expect(200);

      expect(response.body.status).toBe('SUBMITTED_EXTERNALLY');
    });

    it('keeps the decision once a claimed line is billed, whoever paid', async () => {
      const fixture = await seedOrder();
      const claimId = await decidedClaim(fixture);
      await seedInvoice(fixture);

      const response = await revert(fixture.orderId, claimId).expect(409);

      expect(response.body.code).toBe('WARRANTY_CLAIM_BILLED');
      const [claim] = await claimRows(fixture.orderId);
      expect(claim.status).toBe('REJECTED');
    });

    it('keeps the decision once an invoice names the claim', async () => {
      const fixture = await seedOrder();
      const claimId = await decidedClaim(fixture);
      await seedInvoice(fixture);
      await prisma.warrantyClaimLine.deleteMany({
        where: { tenant_id: tenant.tenantId, warranty_claim_id: claimId },
      });
      await prisma.invoice.updateMany({
        where: {
          tenant_id: tenant.tenantId,
          workshop_order_id: fixture.orderId,
        },
        data: { warranty_claim_id: claimId },
      });

      const response = await revert(fixture.orderId, claimId).expect(409);

      expect(response.body.code).toBe('WARRANTY_CLAIM_BILLED');
    });

    it('keeps the decision after an internal close that followed a credited invoice', async () => {
      const fixture = await seedOrder();
      const claimId = await decidedClaim(fixture);
      await seedInvoice(fixture, { fully_credited_at: new Date() });
      await prisma.workshopOrder.updateMany({
        where: { id: fixture.orderId, tenant_id: tenant.tenantId },
        data: { status: 'INVOICED' },
      });

      const response = await revert(fixture.orderId, claimId).expect(409);

      expect(response.body.code).toBe('WARRANTY_CLAIM_BILLED');
    });

    it('keeps the decision once the order was closed without an invoice', async () => {
      const fixture = await seedOrder();
      const claimId = await decidedClaim(fixture);
      await prisma.workshopOrder.updateMany({
        where: { id: fixture.orderId, tenant_id: tenant.tenantId },
        data: { status: 'INVOICED' },
      });

      const response = await revert(fixture.orderId, claimId).expect(409);

      expect(response.body.code).toBe('WARRANTY_CLAIM_BILLED');
    });

    it.each(['DRAFT', 'SUBMITTED_EXTERNALLY', 'CLOSED'] as const)(
      'has no decision to take back on a claim in status %s',
      async (status) => {
        const fixture = await seedOrder();
        const claimId = await createClaim(
          fixture.orderId,
          completeClaimBody(fixture),
        );
        if (status !== 'DRAFT') {
          await patchClaim(fixture.orderId, claimId, {
            status: 'SUBMITTED_EXTERNALLY',
          });
        }
        if (status === 'CLOSED') {
          await patchClaim(fixture.orderId, claimId, { status });
        }
        const before = await claimRows(fixture.orderId);

        const response = await revert(fixture.orderId, claimId).expect(409);

        expect(response.body.code).toBe('WARRANTY_CLAIM_INVALID_TRANSITION');
        expect(await claimRows(fixture.orderId)).toEqual(before);
      },
    );

    it('refuses both steps to a mechanic and to another tenant', async () => {
      const fixture = await seedOrder();
      const claimId = await decidedClaim(fixture);
      const mechanicToken = await createMemberToken('TECH');
      const other = await createTestTenant(basePrisma, 'warranty-after-other');
      extraTenantIds.push(other.tenantId);
      const otherToken = createTestAuthToken(authService, other);

      await refile(fixture.orderId, claimId, mechanicToken).expect(403);
      await revert(fixture.orderId, claimId, mechanicToken).expect(403);
      await refile(fixture.orderId, claimId, otherToken).expect(404);
      await revert(fixture.orderId, claimId, otherToken).expect(404);
      const [claim] = await claimRows(fixture.orderId);
      expect(claim.status).toBe('REJECTED');
    });
  });

  describe('printable summary', () => {
    it('renders a branded PDF summary of the claim', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(
        fixture.orderId,
        completeClaimBody(fixture),
      );

      const body = await requestClaimPdf(
        app.getHttpServer(),
        fixture.orderId,
        claimId,
        adminToken,
      );

      expect(body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(body.length).toBeGreaterThan(100);
    });

    it('renders a PDF when the claim has no lines', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(fixture.orderId, {
        complaint: 'Noise on cold start',
      });

      const body = await requestClaimPdf(
        app.getHttpServer(),
        fixture.orderId,
        claimId,
        adminToken,
      );

      expect(body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(body.length).toBeGreaterThan(100);
    });

    it('prints the order, the claim type, the affected lines and the EUR amounts', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(
        fixture.orderId,
        completeClaimBody(fixture),
      );
      const order = await prisma.workshopOrder.findFirstOrThrow({
        where: { id: fixture.orderId },
        select: { order_number: true },
      });

      const body = await requestClaimPdf(
        app.getHttpServer(),
        fixture.orderId,
        claimId,
        adminToken,
      );

      const text = await readPdfText(body);
      expect(text).toContain('Kulanzantrag');
      expect(text).toContain(order.order_number);
      expect(text).toContain('LAB-KUPPLUNG');
      expect(text).toContain('A1234567');
      expect(text).toContain('250,00');
      expect(text).toContain('1.250,00');
    });

    it('does not hand the PDF to mechanics', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(
        fixture.orderId,
        completeClaimBody(fixture),
      );
      const mechanicToken = await createMemberToken('TECH');

      await request(app.getHttpServer())
        .post(`${claimsPath(fixture.orderId, claimId)}/pdf`)
        .set('Authorization', `Bearer ${mechanicToken}`)
        .expect(403);
      await request(app.getHttpServer())
        .get(`${claimsPath(fixture.orderId, claimId)}/pdf`)
        .set('Authorization', `Bearer ${mechanicToken}`)
        .expect(403);
    });

    it('serves the warranty claim PDF with Content-Disposition: inline and filename', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(
        fixture.orderId,
        completeClaimBody(fixture),
      );

      await request(app.getHttpServer())
        .post(`${claimsPath(fixture.orderId, claimId)}/pdf`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(201);

      const response = await request(app.getHttpServer())
        .get(`${claimsPath(fixture.orderId, claimId)}/pdf`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(response.headers['content-disposition']).toMatch(
        /^inline; filename="[^"]+\.pdf"$/,
      );
    });

    it('matches the invoice PDF Cache-Control header on warranty claim PDF download', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(
        fixture.orderId,
        completeClaimBody(fixture),
      );

      await request(app.getHttpServer())
        .post(`${claimsPath(fixture.orderId, claimId)}/pdf`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(201);

      const order = await prisma.workshopOrder.findFirstOrThrow({
        where: { id: fixture.orderId, tenant_id: tenant.tenantId },
        select: { customer_id: true },
      });
      if (!order.customer_id) {
        throw new Error('Expected customer_id on seeded workshop order');
      }
      const invoiceKey = `invoices/aut-992-${uniqueSuffix()}.pdf`;
      await app.get(PdfStorage).uploadPdf({
        key: invoiceKey,
        body: Buffer.from('%PDF-1.4 invoice'),
        contentType: 'application/pdf',
      });
      const invoice = await prisma.invoice.create({
        data: {
          tenant_id: tenant.tenantId,
          customer_id: order.customer_id,
          site_id: siteId,
          invoice_number: `RE-AUT992-${uniqueSuffix()}`,
          status: 'FINALIZED',
          due_date: new Date(),
          total_net: 100,
          total_tax: 20,
          total_gross: 120,
          pdf_storage_bucket: 'test-invoice-pdf',
          pdf_storage_key: invoiceKey,
          pdf_generated_at: new Date(),
        },
      });

      const [claimRes, invoiceRes] = await Promise.all([
        request(app.getHttpServer())
          .get(`${claimsPath(fixture.orderId, claimId)}/pdf`)
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200),
        request(app.getHttpServer())
          .get(`/api/invoices/${invoice.id}/pdf`)
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200),
      ]);

      expect(claimRes.headers['cache-control']).toBe(
        invoiceRes.headers['cache-control'],
      );
      expect(claimRes.headers['pragma']).toBe(invoiceRes.headers['pragma']);
    });

    it('regenerates the PDF when the workshop order odometer changes after printing', async () => {
      const fixture = await seedOrder();
      const claimId = await createClaim(
        fixture.orderId,
        completeClaimBody(fixture),
      );

      const firstBody = await requestClaimPdf(
        app.getHttpServer(),
        fixture.orderId,
        claimId,
        adminToken,
      );
      const firstText = await readPdfText(firstBody);
      expect(firstText).toContain('84.210 km');

      await new Promise((resolve) => setTimeout(resolve, 2_500));

      await prisma.workshopOrder.update({
        where: { id: fixture.orderId },
        data: { odometer: 120_500 },
      });

      const secondBody = await requestClaimPdf(
        app.getHttpServer(),
        fixture.orderId,
        claimId,
        adminToken,
      );
      const secondText = await readPdfText(secondBody);
      expect(secondText).toContain('120.500 km');
      expect(secondText).not.toContain('84.210 km');
    });

    it('stores pdf_generation_error when the worker hits a non-retryable build failure', async () => {
      const workerSecret = 'warranty-claim-e2e-worker-secret';
      const previousWorkerSecret = process.env.CLOUD_TASKS_WORKER_SECRET;
      process.env.CLOUD_TASKS_WORKER_SECRET = workerSecret;

      const fixture = await seedOrder();
      const claimId = await createClaim(
        fixture.orderId,
        completeClaimBody(fixture),
      );

      const renderer = app.get(WarrantyClaimPdfRenderer);
      const renderSpy = jest.spyOn(renderer, 'render').mockRejectedValue(
        new UnprocessableEntityException({
          code: 'SELLER_IDENTITY_INCOMPLETE',
          message:
            'The workshop order has no legal entity for the document header.',
        }),
      );

      try {
        const payload = signPdfTaskPayload(
          {
            kind: 'warranty-claim',
            resourceId: claimId,
            tenantId: tenant.tenantId,
          },
          workerSecret,
        );

        await request(app.getHttpServer())
          .post(`${claimsPath(fixture.orderId, claimId)}/pdf/worker`)
          .set('x-cloud-tasks-secret', workerSecret)
          .set('x-tenant-id', tenant.tenantId)
          .send(payload)
          .expect(204);

        const stored = await prisma.warrantyClaim.findFirstOrThrow({
          where: { id: claimId, tenant_id: tenant.tenantId },
          select: { pdf_generation_error: true },
        });
        expect(stored.pdf_generation_error).toBe(
          'The workshop order has no legal entity for the document header.',
        );
      } finally {
        renderSpy.mockRestore();
        if (previousWorkerSecret === undefined) {
          delete process.env.CLOUD_TASKS_WORKER_SECRET;
        } else {
          process.env.CLOUD_TASKS_WORKER_SECRET = previousWorkerSecret;
        }
      }
    });

    it('does not store pdf_generation_error when the worker hits a retryable render failure', async () => {
      const workerSecret = 'warranty-claim-e2e-worker-secret';
      const previousWorkerSecret = process.env.CLOUD_TASKS_WORKER_SECRET;
      process.env.CLOUD_TASKS_WORKER_SECRET = workerSecret;

      const fixture = await seedOrder();
      const claimId = await createClaim(
        fixture.orderId,
        completeClaimBody(fixture),
      );

      const renderer = app.get(WarrantyClaimPdfRenderer);
      const renderSpy = jest
        .spyOn(renderer, 'render')
        .mockRejectedValue(
          new InternalServerErrorException('PDF renderer crashed'),
        );

      try {
        const payload = signPdfTaskPayload(
          {
            kind: 'warranty-claim',
            resourceId: claimId,
            tenantId: tenant.tenantId,
          },
          workerSecret,
        );

        await request(app.getHttpServer())
          .post(`${claimsPath(fixture.orderId, claimId)}/pdf/worker`)
          .set('x-cloud-tasks-secret', workerSecret)
          .set('x-tenant-id', tenant.tenantId)
          .send(payload)
          .expect(500);

        const stored = await prisma.warrantyClaim.findFirstOrThrow({
          where: { id: claimId, tenant_id: tenant.tenantId },
          select: { pdf_generation_error: true },
        });
        expect(stored.pdf_generation_error).toBeNull();
      } finally {
        renderSpy.mockRestore();
        if (previousWorkerSecret === undefined) {
          delete process.env.CLOUD_TASKS_WORKER_SECRET;
        } else {
          process.env.CLOUD_TASKS_WORKER_SECRET = previousWorkerSecret;
        }
      }
    });

    it('queues the warranty claim PDF and renders it only on the worker request', async () => {
      const workerSecret = 'warranty-claim-e2e-worker-secret';
      process.env.CLOUD_TASKS_WORKER_SECRET = workerSecret;
      process.env.CLOUD_TASKS_TARGET_BASE_URL =
        process.env.CLOUD_TASKS_TARGET_BASE_URL ?? 'http://127.0.0.1:3000/api';

      const fixture = await seedOrder();
      const claimId = await createClaim(
        fixture.orderId,
        completeClaimBody(fixture),
      );

      const renderer = app.get(WarrantyClaimPdfRenderer);
      const renderSpy = jest.spyOn(renderer, 'render');

      const cloudTasks = app.get(CloudTasksService);
      const previousWorkerSecret = process.env.CLOUD_TASKS_WORKER_SECRET;
      const isEnabledSpy = jest
        .spyOn(cloudTasks, 'isEnabled')
        .mockReturnValue(true);
      const enqueueSpy = jest
        .spyOn(cloudTasks, 'enqueuePdfGeneration')
        .mockImplementation(async () => ({ taskId: 'task-warranty-claim-1' }));

      try {
        const queued = await request(app.getHttpServer())
          .post(`${claimsPath(fixture.orderId, claimId)}/pdf`)
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(201);

        expect(queued.body).toMatchObject({
          enqueued: true,
          taskId: 'task-warranty-claim-1',
        });

        expect(enqueueSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            kind: 'warranty-claim',
            resourceId: claimId,
            workerRelativePath: `workshop/orders/${fixture.orderId}/warranty-claims/${claimId}/pdf/worker`,
          }),
        );
        expect(renderSpy).not.toHaveBeenCalled();

        await request(app.getHttpServer())
          .get(`${claimsPath(fixture.orderId, claimId)}/pdf`)
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(404);

        const payload = signPdfTaskPayload(
          {
            kind: 'warranty-claim',
            resourceId: claimId,
            tenantId: tenant.tenantId,
          },
          workerSecret,
        );

        await request(app.getHttpServer())
          .post(`${claimsPath(fixture.orderId, claimId)}/pdf/worker`)
          .set('x-cloud-tasks-secret', workerSecret)
          .set('x-tenant-id', tenant.tenantId)
          .send(payload)
          .expect(204);

        const body = await downloadClaimPdf(
          app.getHttpServer(),
          fixture.orderId,
          claimId,
          adminToken,
        );
        expect(body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      } finally {
        renderSpy.mockRestore();
        isEnabledSpy.mockRestore();
        enqueueSpy.mockRestore();
        if (previousWorkerSecret === undefined) {
          delete process.env.CLOUD_TASKS_WORKER_SECRET;
        } else {
          process.env.CLOUD_TASKS_WORKER_SECRET = previousWorkerSecret;
        }
      }
    });
  });
});
