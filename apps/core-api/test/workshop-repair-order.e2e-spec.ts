import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import sharp from 'sharp';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import { MechanicMediaStorage } from '../src/mechanic/mechanic-media.storage.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { WorkshopEstimatePdfRenderer } from '../src/workshop/workshop-estimate-pdf.renderer.js';
import { createE2eApp, deleteDocumentBrandRows } from './helpers/e2e-suite.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import { lettersAndDigits, readPdfText } from './pdf-text-test-utils.js';
import { enableEstimateSend, restoreEnv } from './support/estimate-test-app.js';
import { createInMemoryPdfArchive } from './support/in-memory-pdf-archive.js';
import {
  cleanupTestTenantGraph,
  createSiteMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(120_000);

const HOUR_MS = 3_600_000;

describe('AUT-4909 repair order signed at drop-off (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenantId: string;
  let tenant: TestTenantResult;
  let prisma: PrismaService;
  let token: string;
  let techToken: string;
  let mechanicId: string;
  let siteId: string;
  let legalEntityId: string;
  let restoreEstimateSend: () => void;
  let signaturePng: string;
  const archive = createInMemoryPdfArchive('aut4909-repair-order');
  const previousBucket = process.env.INVOICE_PDF_BUCKET;
  const previousMediaBucket = process.env.WORKSHOP_MEDIA_BUCKET;
  const previousSecretKey = process.env.SECRET_ENCRYPTION_KEY;
  /** The condition signature is read back and checked against its digest. */
  const storedSignatures = new Map<string, Buffer>();
  const media: Partial<MechanicMediaStorage> = {
    uploadCheckInSignature: async ({ bytes, objectId }) => {
      const storageKey = `tenants/t/check-in/${objectId}.png`;
      storedSignatures.set(storageKey, bytes);
      return { storageBucket: 'aut4909-media', storageKey };
    },
    readObjectBytes: async (_bucket, key) => storedSignatures.get(key)!,
    generateSignedReadUrl: async () => 'https://example.test/signature.png',
    deleteObjectIfExists: async () => undefined,
  };

  const http = () => request(app.getHttpServer());
  const auth = (authorization = `Bearer ${token}`) => ({
    Authorization: authorization,
  });
  const base = (orderId: string) =>
    `/api/workshop/orders/${orderId}/repair-orders`;

  const state = async (orderId: string) =>
    (await http().get(base(orderId)).set(auth()).expect(200)).body;

  const download = async (url: string) => {
    const res = await http()
      .get(url)
      .set(auth())
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    return res.body as Buffer;
  };

  const pdfText = async (orderId: string, id: string) => {
    const { text } = await readPdfText(
      await download(`${base(orderId)}/${id}/pdf`),
    );
    return lettersAndDigits(text);
  };

  async function newCustomer() {
    return prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Synthetic',
        last_name: 'Signer',
        type: 'PRIVATE',
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
        email: `aut4909-${randomUUID()}@example.com`,
        contact_email_ok: true,
      },
    });
  }

  async function newOrder(
    options: {
      customerId?: string;
      site?: string;
      purpose?: 'CUSTOMER_REPAIR' | 'STOCK_PREP';
    } = {},
  ) {
    const customerId = options.customerId ?? (await newCustomer()).id;
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'VW',
        model: 'Golf',
        year: 2020,
        plate: 'W-4909X',
        vin: `VIN-4909-${randomUUID()}`,
        customer_id: customerId,
      },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: options.site ?? siteId,
        order_number: `AUT4909-${randomUUID().slice(0, 12)}`,
        customer_id: customerId,
        vehicle_id: vehicle.id,
        mechanic_id: options.site ? null : mechanicId,
        purpose: options.purpose ?? 'CUSTOMER_REPAIR',
        odometer: 88000,
        fuel_level: 50,
        status: 'INTAKE',
        reported_issue: 'Brakes squeak',
      },
    });
    const task = await prisma.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: order.id,
        title: 'Check the brakes',
      },
    });
    return { orderId: order.id, taskId: task.id, customerId };
  }

  async function sign(orderId: string, patch: Record<string, unknown> = {}) {
    const { draft } = await state(orderId);
    return http()
      .post(`${base(orderId)}/sign`)
      .set(auth())
      .send({
        signature: signaturePng,
        signedByName: 'Synthetic Signer',
        locale: 'de',
        priceMode: 'BY_EFFORT',
        channel: 'TABLET',
        contentSha256: draft.contentSha256,
        ...patch,
      });
  }

  const saveTerms = (bodyDe: string) =>
    http()
      .post(`/api/workshop/repair-order-terms?legalEntityId=${legalEntityId}`)
      .set(auth())
      .send({ bodyDe, bodyEn: '' })
      .expect(201);

  const setRequirement = (repairOrderRequirement: string) =>
    http()
      .patch(`/api/legal-entities/${legalEntityId}`)
      .set(auth())
      .send({ repairOrderRequirement })
      .expect(200);

  const setTaskStatus = (orderId: string, taskId: string, status: string) =>
    http()
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set(auth())
      .send({ status });

  beforeAll(async () => {
    process.env.INVOICE_PDF_BUCKET = 'aut4909-repair-order';
    process.env.WORKSHOP_MEDIA_BUCKET = 'aut4909-media';
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    restoreEstimateSend = enableEstimateSend();
    app = await createE2eApp(
      (builder) =>
        builder
          .overrideProvider(PdfStorage)
          .useValue(archive)
          .overrideProvider(MechanicMediaStorage)
          .useValue(media)
          .overrideProvider(WorkshopEstimatePdfRenderer)
          .useValue({
            render: async () => Buffer.from('%PDF-1.4 estimate stub'),
          }),
      { productionErrorFilter: true },
    );
    basePrisma = app.get(PrismaService);
    const authService = app.get(AuthService);
    tenant = await createTestTenant(basePrisma, 'aut4909');
    tenantId = tenant.tenantId;
    token = createTestAuthToken(authService, tenant);
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    legalEntityId = (
      await prisma.site.findFirstOrThrow({
        where: { tenant_id: tenantId, id: siteId },
        select: { legal_entity_id: true },
      })
    ).legal_entity_id;

    techToken = await createSiteMemberBearer(
      basePrisma,
      authService,
      tenant,
      'TECH',
      siteId,
    );
    const tech = await basePrisma.user.findUniqueOrThrow({
      where: { firebaseUid: `e2e-tech-${tenantId}` },
      select: { id: true },
    });
    mechanicId = (
      await prisma.employee.create({
        data: {
          tenant_id: tenantId,
          name: 'Synthetic Mechanic',
          role: 'MECHANIC',
          is_active: true,
          user_id: tech.id,
        },
      })
    ).id;
    await prisma.attendanceEvent.create({
      data: {
        tenant_id: tenantId,
        employee_id: mechanicId,
        type: 'CLOCK_IN',
        source: 'SELF',
        occurred_at: new Date(Date.now() - HOUR_MS),
      },
    });
    signaturePng = `data:image/png;base64,${(
      await sharp({
        create: { width: 120, height: 60, channels: 4, background: '#000' },
      })
        .png()
        .toBuffer()
    ).toString('base64')}`;
  });

  afterAll(async () => {
    restoreEstimateSend?.();
    restoreEnv('INVOICE_PDF_BUCKET', previousBucket);
    restoreEnv('WORKSHOP_MEDIA_BUCKET', previousMediaBucket);
    restoreEnv('SECRET_ENCRYPTION_KEY', previousSecretKey);
    await prisma.laborEntry.updateMany({
      where: { tenant_id: tenantId, ended_at: null },
      data: { ended_at: new Date() },
    });
    await prisma.domainEventConsumerDelivery.deleteMany({
      where: { tenant_id: tenantId },
    });
    await deleteDocumentBrandRows(basePrisma, prisma, tenantId);
    await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app, basePrisma);
  });

  it('WHEN the customer signs and a task is added THEN the signed PDF stays and the new task is not signed', async () => {
    await saveTerms('Bedingungen Fassung eins');
    const { orderId, taskId } = await newOrder();
    expect(await state(orderId)).toMatchObject({
      requirement: 'REMIND',
      needed: true,
      signed: false,
      unsignedTaskIds: [],
    });

    const signed = await sign(orderId, {
      channel: 'CHECK_IN',
      priceMode: 'UPPER_LIMIT',
      upperLimitCents: 45_000,
    });
    expect(signed.status).toBe(201);
    const id = signed.body.id as string;
    const before = await download(`${base(orderId)}/${id}/pdf`);
    const text = await pdfText(orderId, id);
    expect(text).toContain(lettersAndDigits('Check the brakes'));
    expect(text).toContain(lettersAndDigits('Bedingungen Fassung eins'));

    const row = await prisma.workshopRepairOrder.findFirstOrThrow({
      where: { tenant_id: tenantId, id },
    });
    expect(row).toMatchObject({
      status: 'SIGNED',
      channel: 'CHECK_IN',
      signed_by_name: 'Synthetic Signer',
      terms_version: 1,
      upper_limit_cents: 45_000,
    });
    expect(row.retain_until).not.toBeNull();
    const order = await prisma.workshopOrder.findFirstOrThrow({
      where: { tenant_id: tenantId, id: orderId },
    });
    expect(order.approval_limit_cents).toBe(45_000);
    const changes = await http()
      .get(`/api/workshop/orders/${orderId}/intake-changes`)
      .set(auth())
      .expect(200);
    expect(JSON.stringify(changes.body)).toContain('45000');

    const added = await http()
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set(auth())
      .send({ title: 'Change the wiper blades' })
      .expect(201);
    const after = await state(orderId);
    expect(after.unsignedTaskIds).toEqual([added.body.id]);
    expect(after.unsignedTaskIds).not.toContain(taskId);
    expect(await download(`${base(orderId)}/${id}/pdf`)).toEqual(before);
  });

  it('WHEN the check-in is signed and then the repair order THEN the order holds both documents', async () => {
    const { orderId } = await newOrder();
    // Check-in uploads are recorded against the advisor's employee.
    const advisor = await basePrisma.user.findUniqueOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
      select: { id: true },
    });
    await prisma.employee.create({
      data: {
        tenant_id: tenantId,
        name: 'Synthetic Advisor',
        role: 'SERVICE_ADVISOR',
        user_id: advisor.id,
      },
    });
    const checkIn = `/api/workshop/orders/${orderId}/check-in`;
    const draft = await http()
      .post(checkIn)
      .set(auth())
      .send({ id: randomUUID() })
      .expect(201);
    const signatureId = randomUUID();
    await http()
      .post(`${checkIn}/media`)
      .set(auth())
      .field('client_upload_id', signatureId)
      .field('purpose', 'CHECK_IN_SIGNATURE')
      .field('expected_revision', String(draft.body.revision))
      .attach('file', Buffer.from(signaturePng.split(',')[1], 'base64'), {
        filename: 'signature.png',
        contentType: 'image/png',
      })
      .expect(201);
    const uploaded = await http().get(checkIn).set(auth()).expect(200);
    await http()
      .post(`${checkIn}/complete`)
      .set(auth())
      .send({
        expected_revision: uploaded.body.revision,
        signature_media_id: signatureId,
        signed_by_name: 'Synthetic Signer',
        acknowledgement_version: 'check-in-signature-v1',
        acknowledgement_locale: 'de',
        acknowledged: true,
      })
      .expect(200);

    expect((await sign(orderId, { channel: 'CHECK_IN' })).status).toBe(201);
    await download(`${checkIn}/protocol/pdf`);
    expect((await state(orderId)).documents).toMatchObject([
      { status: 'SIGNED', channel: 'CHECK_IN' },
    ]);
  });

  it('WHEN the customer of the order changes THEN the printed unsigned sheet is gone', async () => {
    const { orderId } = await newOrder();
    await http()
      .post(`${base(orderId)}/print`)
      .set(auth())
      .send({ locale: 'de', priceMode: 'BY_EFFORT' })
      .expect(201);
    const other = await newCustomer();
    await http()
      .patch(`/api/workshop/orders/${orderId}`)
      .set(auth())
      .send({ customerId: other.id })
      .expect(200);
    expect((await state(orderId)).documents).toEqual([]);
  });

  it('WHEN only the payer of the order changes THEN the printed unsigned sheet is gone', async () => {
    const { orderId } = await newOrder();
    await http()
      .post(`${base(orderId)}/print`)
      .set(auth())
      .send({ locale: 'de', priceMode: 'BY_EFFORT' })
      .expect(201);
    const payer = await newCustomer();
    await http()
      .patch(`/api/workshop/orders/${orderId}`)
      .set(auth())
      .send({ billToCustomerId: payer.id })
      .expect(200);
    expect((await state(orderId)).documents).toEqual([]);
  });

  it('WHEN new terms are saved THEN the older signed document keeps its text', async () => {
    await saveTerms('Bedingungen alt');
    const { orderId } = await newOrder();
    const first = await sign(orderId);
    expect(first.status).toBe(201);
    const before = await download(`${base(orderId)}/${first.body.id}/pdf`);

    await saveTerms('Bedingungen neu');
    expect(await download(`${base(orderId)}/${first.body.id}/pdf`)).toEqual(
      before,
    );
    const second = await sign(orderId);
    expect(second.status).toBe(201);
    expect(await pdfText(orderId, first.body.id)).toContain(
      lettersAndDigits('Bedingungen alt'),
    );
    expect(await pdfText(orderId, second.body.id)).toContain(
      lettersAndDigits('Bedingungen neu'),
    );
    const { documents } = await state(orderId);
    const versions = documents.map(
      (document: { termsVersion: number }) => document.termsVersion,
    );
    expect(versions[0]).toBe(versions[1] + 1);
  });

  it('WHEN the order changed after it was shown THEN signing is refused', async () => {
    const { orderId } = await newOrder();
    const { draft } = await state(orderId);
    await http()
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set(auth())
      .send({ title: 'Late task' })
      .expect(201);
    const res = await sign(orderId, { contentSha256: draft.contentSha256 });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('WORKSHOP_REPAIR_ORDER_CONTENT_CHANGED');
  });

  it('WHEN a repair order is required THEN work starts only with a recorded reason, which the history shows', async () => {
    await setRequirement('REQUIRED');
    const { orderId, taskId } = await newOrder();

    const office = await setTaskStatus(orderId, taskId, 'IN_PROGRESS');
    expect(office.status).toBe(409);
    expect(office.body.code).toBe('WORKSHOP_REPAIR_ORDER_REQUIRED');
    const mechanic = await http()
      .post(`/api/mechanic/tasks/${taskId}/start`)
      .set(auth(techToken));
    expect(mechanic.status).toBe(409);
    expect(mechanic.body.code).toBe('WORKSHOP_REPAIR_ORDER_REQUIRED');
    const completed = await http()
      .post(`/api/mechanic/tasks/${taskId}/complete`)
      .set(auth(techToken));
    expect(completed.status).toBe(409);
    expect(completed.body.code).toBe('WORKSHOP_REPAIR_ORDER_REQUIRED');
    expect(
      await prisma.laborEntry.count({
        where: { tenant_id: tenantId, workshop_task_id: taskId },
      }),
    ).toBe(0);

    const waived = await http()
      .post(`${base(orderId)}/waiver`)
      .set(auth())
      .send({ reason: 'Key box drop-off' })
      .expect(200);
    expect(waived.body).toMatchObject({
      needed: false,
      waiver: { reason: 'Key box drop-off' },
    });
    const history = await http()
      .get(`/api/workshop/orders/${orderId}/history`)
      .set(auth())
      .expect(200);
    expect(JSON.stringify(history.body.data)).toContain('Key box drop-off');

    await http()
      .post(`/api/mechanic/tasks/${taskId}/start`)
      .set(auth(techToken))
      .expect(200);
    await setRequirement('REMIND');
  });

  it('WHEN the order is internal THEN nobody is asked and work is not blocked', async () => {
    await setRequirement('REQUIRED');
    const { orderId, taskId } = await newOrder({ purpose: 'STOCK_PREP' });
    expect(await state(orderId)).toMatchObject({
      isInternal: true,
      needed: false,
    });
    const refused = await sign(orderId);
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe('WORKSHOP_REPAIR_ORDER_INTERNAL');
    await setTaskStatus(orderId, taskId, 'IN_PROGRESS').expect(200);
    await setRequirement('REMIND');
  });

  it('WHEN the printed sheet comes back as a scan THEN it counts as signed and only then sets the limit', async () => {
    const { orderId } = await newOrder();
    const printed = await http()
      .post(`${base(orderId)}/print`)
      .set(auth())
      .send({
        locale: 'de',
        priceMode: 'UPPER_LIMIT',
        upperLimitCents: 30_000,
      })
      .expect(201);
    const id = printed.body.id as string;
    expect(await state(orderId)).toMatchObject({
      needed: true,
      signed: false,
    });
    const limit = async () =>
      (
        await prisma.workshopOrder.findFirstOrThrow({
          where: { tenant_id: tenantId, id: orderId },
        })
      ).approval_limit_cents;
    expect(await limit()).toBeNull();

    const scan = Buffer.from('%PDF-1.7 synthetic signed scan');
    const upload = () =>
      http()
        .post(`${base(orderId)}/${id}/scan`)
        .set(auth())
        .field('signedByName', 'Synthetic Signer')
        .attach('file', scan, {
          filename: 'scan.pdf',
          contentType: 'application/pdf',
        });
    await upload().expect(201);
    expect(await state(orderId)).toMatchObject({
      needed: false,
      signed: true,
      documents: [{ status: 'SIGNED', channel: 'PAPER', hasScan: true }],
    });
    expect(await limit()).toBe(30_000);
    expect(await download(`${base(orderId)}/${id}/scan`)).toEqual(scan);
    const again = await upload();
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('WORKSHOP_REPAIR_ORDER_ALREADY_SIGNED');
  });

  it('WHEN an estimate is approved THEN the order counts as placed', async () => {
    await seedReadySellerAndAccountingProfile(prisma, tenantId);
    await setRequirement('REQUIRED');
    const { orderId, taskId } = await newOrder();
    await http()
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
      .set(auth())
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'LABOR',
            itemNo: 'AW-1',
            description: 'Brake check',
            qty: 1,
            unitPrice: 160,
          },
        ],
      })
      .expect(200);
    const estimate = await http()
      .post(`/api/workshop/orders/${orderId}/estimates`)
      .set(auth())
      .expect(201);
    const versionId = estimate.body.versions[0].id as string;
    await http()
      .post(`/api/workshop/estimates/${versionId}/send`)
      .set(auth())
      .expect(200);
    await http()
      .post(`/api/workshop/estimates/${versionId}/approve-advisor`)
      .set(auth())
      .send({
        decision: 'APPROVED',
        channel: 'PHONE',
        amount_quoted_gross: '192.00',
        note: 'Confirmed on the phone by the synthetic customer.',
      })
      .expect(201);

    expect(await state(orderId)).toMatchObject({
      needed: false,
      approvedEstimate: true,
    });
    await setTaskStatus(orderId, taskId, 'IN_PROGRESS').expect(200);
    await setRequirement('REMIND');
  });

  it('answers 404 for an order of another site and 403 for a mechanic', async () => {
    const other = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
        code: 'OTHER',
        name: 'Other site',
      },
    });
    const foreign = await newOrder({ site: other.id });
    await http().get(base(foreign.orderId)).set(auth()).expect(404);
    await http()
      .post(`${base(foreign.orderId)}/waiver`)
      .set(auth())
      .send({ reason: 'x' })
      .expect(404);

    const { orderId } = await newOrder();
    await http().get(base(orderId)).set(auth(techToken)).expect(403);
    await http()
      .post(`${base(orderId)}/waiver`)
      .set(auth(techToken))
      .send({ reason: 'x' })
      .expect(403);
  });

  it('refuses in the database to change frozen content or a signature', async () => {
    const { orderId } = await newOrder();
    const signed = await sign(orderId);
    expect(signed.status).toBe(201);
    const where = { tenant_id: tenantId, id: signed.body.id as string };
    for (const data of [
      { snapshot_json: {} },
      { pdf: new Uint8Array([1]) },
      { signed_by_name: 'Somebody else' },
      { status: 'PRINTED' as const },
    ]) {
      await expect(
        prisma.workshopRepairOrder.updateMany({ where, data }),
      ).rejects.toThrow(/never changes/);
    }
  });

  it('WHEN the customer asks for the data and then deletion THEN the signed document is exported and stays', async () => {
    const customer = await newCustomer();
    const { orderId } = await newOrder({ customerId: customer.id });
    const signed = await sign(orderId);
    expect(signed.status).toBe(201);
    await http()
      .post(`${base(orderId)}/print`)
      .set(auth())
      .send({ locale: 'de', priceMode: 'BY_EFFORT' })
      .expect(201);

    const exported = await http()
      .get(`/api/customers/${customer.id}/art15-export`)
      .set(auth())
      .expect(200);
    expect(exported.body.repair_orders).toHaveLength(1);
    expect(exported.body.repair_orders[0].documents).toHaveLength(2);

    await prisma.workshopOrder.updateMany({
      where: { tenant_id: tenantId, id: orderId },
      data: { status: 'CANCELLED' },
    });
    await http()
      .post(`/api/customers/${customer.id}/erase`)
      .set(auth())
      .send({})
      .expect(201);
    const left = await prisma.workshopRepairOrder.findMany({
      where: { tenant_id: tenantId, workshop_order_id: orderId },
      select: { status: true, signed_by_name: true },
    });
    expect(left).toEqual([
      { status: 'SIGNED', signed_by_name: 'Synthetic Signer' },
    ]);
  });

  it('WHEN a customer with a waiver is erased THEN neither the audit log nor the history holds the reason', async () => {
    const reason = `Phone call with Synthetic Signer ${randomUUID()}`;
    const customer = await newCustomer();
    const { orderId } = await newOrder({ customerId: customer.id });
    await http()
      .post(`${base(orderId)}/waiver`)
      .set(auth())
      .send({ reason })
      .expect(200);
    const history = async () =>
      JSON.stringify(
        (
          await http()
            .get(`/api/workshop/orders/${orderId}/history`)
            .set(auth())
            .expect(200)
        ).body.data,
      );
    const auditRows = async () =>
      JSON.stringify(
        await prisma.auditLog.findMany({
          where: { tenant_id: tenantId, entity_id: orderId },
          select: { diff: true, before: true, after: true },
        }),
      );
    expect(await history()).toContain(reason);
    // The waiver is logged, without its text.
    expect(await auditRows()).toContain('repair_order_waived_at');
    expect(await auditRows()).not.toContain(reason);

    await prisma.workshopOrder.updateMany({
      where: { tenant_id: tenantId, id: orderId },
      data: { status: 'CANCELLED' },
    });
    await http()
      .post(`/api/customers/${customer.id}/erase`)
      .set(auth())
      .send({})
      .expect(201);

    expect(await auditRows()).not.toContain(reason);
    const after = await history();
    expect(after).toContain('repairOrderWaiver');
    expect(after).not.toContain(reason);
  });
});
