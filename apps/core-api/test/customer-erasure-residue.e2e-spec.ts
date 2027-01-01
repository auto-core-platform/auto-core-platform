import { INestApplication } from '@nestjs/common';
import { ImportEntityType, ImportRowAction } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { REVEAL_CUSTOMER_PHONES } from '../src/customer/customer-phones.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SignatureRequestService } from '../src/signature/signature-request.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createMemberBearer,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

const SUFFIX = Date.now().toString(36);
const LAST_NAME = `Residue${SUFFIX}`;
const EMAIL = `residue-${SUFFIX}@example.com`;
const MOBILE = '0664 4905111';
const WORK = '0316 4905222';

describe('Customer erasure leaves no personal data in open processes (AUT-2818, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let otherPrisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let token: string;
  let customerId: string;
  let otherCustomerId: string;
  let signatureId: string;
  let bookingIds: string[];
  let otherTenantBookingId: string;
  let siteId: string;
  let legalEntityId: string;
  let connectionId: string;
  let privacyVersionId: string;

  async function seedBooking(
    db: PrismaService,
    tid: string,
    site: string,
    typeId: string,
    email: string,
  ) {
    const row = await db.workshopBookingRequest.create({
      data: {
        tenant_id: tid,
        site_id: site,
        appointment_type_id: typeId,
        customer_name: `Erika ${LAST_NAME}`,
        email,
        email_normalized: email.toLowerCase(),
        phone: '+43 660 1234567',
        message: `Rückruf ${LAST_NAME}`,
        plate: 'W 2 AA',
        plate_normalized: 'W2AA',
        pending_expires_at: new Date(Date.now() + 15 * 60_000),
      },
    });
    return row.id;
  }

  async function seedAppointmentType(db: PrismaService, tid: string) {
    const type = await db.workshopAppointmentType.create({
      data: {
        tenant_id: tid,
        name: 'Inspection',
        default_duration_minutes: 60,
        is_online_bookable: true,
      },
    });
    return type.id;
  }

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'aut2818a');
    const other = await createTestTenant(basePrisma, 'aut2818b');
    tenantId = tenant.tenantId;
    otherTenantId = other.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    otherPrisma = createTenantAwarePrisma(basePrisma, otherTenantId);
    token = await createMemberBearer(
      basePrisma,
      app.get(AuthService),
      tenant,
      'OWNER',
    );
    siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const otherSiteId = await resolveTestMainSiteId(basePrisma, otherTenantId);

    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        type: 'PRIVATE',
        first_name: 'Erika',
        last_name: LAST_NAME,
        email: EMAIL,
        phone: MOBILE,
        phone_kind: 'MOBILE',
        further_phones: [{ phone: WORK, kind: 'WORK', note: LAST_NAME }],
        further_phone_digits: ' 03164905222 ',
      },
    });
    customerId = customer.id;
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        customer_id: customerId,
      },
    });
    await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        order_number: `WO-${SUFFIX}`,
        customer_id: customerId,
        vehicle_id: vehicle.id,
        // Cancelled: an open order would block the erasure.
        status: 'CANCELLED',
        odometer: 1000,
        fuel_level: 50,
        callback_phone: WORK,
        intake_snapshot: { order: { callback_phone: WORK } },
      },
    });
    const otherCustomer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        type: 'PRIVATE',
        first_name: 'Hans',
        last_name: `Other${SUFFIX}`,
        email: `other-${SUFFIX}@example.com`,
      },
    });
    otherCustomerId = otherCustomer.id;

    const legalEntity = await prisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantId },
      select: { id: true },
    });
    legalEntityId = legalEntity.id;
    const connection = await prisma.autosignConnection.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
        base_url: 'https://autosign.example.com',
        api_user_id: 'acp-user',
        api_key_envelope: 'envelope:test',
        enabled: true,
        avv_confirmed_at: new Date(),
      },
    });
    connectionId = connection.id;
    const template = await prisma.privacyDeclarationTemplate.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
        customer_type: 'PRIVATE',
      },
    });
    const privacyVersion =
      await prisma.privacyDeclarationTemplateVersion.create({
        data: {
          tenant_id: tenantId,
          template_id: template.id,
          version_number: 1,
          notice_text_version: '2026-12',
          consent_text_version: '2026-12',
          pdf_file_name: 'dse.pdf',
          pdf_size_bytes: 4,
          pdf_sha256: 'a'.repeat(64),
          pdf_bytes: Buffer.from('%PDF'),
        },
      });
    privacyVersionId = privacyVersion.id;
    const signature = await prisma.signatureRequest.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        legal_entity_id: legalEntityId,
        connection_id: connectionId,
        kind: 'CUSTOMER_PRIVACY_DECLARATION',
        customer_id: customerId,
        privacy_template_version_id: privacyVersionId,
        channel: 'TABLET',
        status: 'PREPARING',
        external_folder_id: `folder-${SUFFIX}`,
        document_sha256: 'a'.repeat(64),
      },
    });
    signatureId = signature.id;

    const invoice = await prisma.invoice.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        customer_id: customerId,
        // Cancelled: an unpaid issued invoice would block the erasure.
        status: 'CANCELLED',
        invoice_number: `RE-${SUFFIX}`,
        due_date: new Date(),
        total_net: 100,
        total_tax: 20,
        total_gross: 120,
      },
    });
    await prisma.invoiceDelivery.create({
      data: {
        tenant_id: tenantId,
        invoice_id: invoice.id,
        channel: 'EMAIL',
        state: 'SENT',
        recipient_email: EMAIL,
        request_key: `request-${SUFFIX}`,
      },
    });

    await prisma.customerCollectionContact.create({
      data: {
        tenant_id: tenantId,
        customer_id: customerId,
        outcome: 'REACHED',
        note: `Zahlt in Raten ${LAST_NAME}`,
      },
    });

    const typeId = await seedAppointmentType(prisma, tenantId);
    bookingIds = [
      await seedBooking(prisma, tenantId, siteId, typeId, EMAIL),
      await seedBooking(
        prisma,
        tenantId,
        siteId,
        typeId,
        `other-${SUFFIX}@example.com`,
      ),
    ];
    const otherTypeId = await seedAppointmentType(otherPrisma, otherTenantId);
    otherTenantBookingId = await seedBooking(
      otherPrisma,
      otherTenantId,
      otherSiteId,
      otherTypeId,
      EMAIL,
    );

    const job = await prisma.importJob.create({
      data: {
        tenant_id: tenantId,
        entity_type: ImportEntityType.CUSTOMER,
        source_system: 'e2e-2818',
        file_name: 'customers.csv',
        file_sha256: 'sha-2818',
        status: 'APPLIED',
        mapping_json: {},
        options_json: {},
        totals_json: { rows: 3 },
      },
    });
    await prisma.importJobRow.createMany({
      data: [
        { row_no: 1, entity_id: customerId, name: LAST_NAME },
        { row_no: 2, entity_id: customerId, name: LAST_NAME },
        { row_no: 3, entity_id: otherCustomerId, name: `Other${SUFFIX}` },
      ].map((row) => ({
        tenant_id: tenantId,
        import_job_id: job.id,
        row_no: row.row_no,
        action: ImportRowAction.UPDATE,
        entity_id: row.entity_id,
        normalized_json: { first_name: 'Erika', last_name: row.name },
        before_snapshot_json: { last_name: row.name },
      })),
    });
  });

  afterAll(async () => {
    if (!app) return;
    try {
      await cleanupTestTenantGraph(basePrisma, tenantId);
      await cleanupTestTenantGraph(basePrisma, otherTenantId);
    } finally {
      await teardownTestApp(app, basePrisma);
    }
  });

  /** Every table that holds personal data of a customer and what it must look like after the erasure. */
  const PERSONAL_DATA_TABLES: Record<string, () => Promise<void>> = {
    invoice_deliveries: async () => {
      const rows = await prisma.invoiceDelivery.findMany({
        where: { tenant_id: tenantId },
      });
      expect(rows.map((row) => row.recipient_email)).toEqual([null]);
    },
    customers: async () => {
      const row = await prisma.customer.findFirstOrThrow({
        where: { id: customerId, tenant_id: tenantId },
        omit: REVEAL_CUSTOMER_PHONES,
      });
      expect(JSON.stringify(row)).not.toContain(LAST_NAME);
      expect(JSON.stringify(row)).not.toContain(EMAIL);
      expect(row).toMatchObject({
        phone: null,
        phone_digits: null,
        phone_kind: null,
        further_phones: [],
        further_phone_digits: null,
      });
    },
    workshop_orders: async () => {
      const rows = await prisma.workshopOrder.findMany({
        where: {
          tenant_id: tenantId,
          site_id: siteId,
          customer_id: customerId,
        },
        select: { callback_phone: true, intake_snapshot: true },
      });
      expect(rows).toEqual([{ callback_phone: null, intake_snapshot: null }]);
    },
    customer_collection_contacts: async () => {
      const count = await prisma.customerCollectionContact.count({
        where: { tenant_id: tenantId, customer_id: customerId },
      });
      expect(count).toBe(0);
    },
    signature_requests: async () => {
      const row = await prisma.signatureRequest.findFirstOrThrow({
        where: { id: signatureId, tenant_id: tenantId },
      });
      expect(row.status).toBe('CANCELLED');
      expect(row.cancel_reason).toBe('CUSTOMER_ERASED');
    },
    workshop_booking_requests: async () => {
      const rows = await prisma.workshopBookingRequest.findMany({
        where: { tenant_id: tenantId, id: bookingIds[0] },
      });
      const text = JSON.stringify(rows);
      expect(rows).toHaveLength(1);
      expect(text).not.toContain(LAST_NAME);
      expect(text.toLowerCase()).not.toContain(EMAIL);
      expect(rows[0].phone).toBeNull();
    },
    import_job_rows: async () => {
      const rows = await prisma.importJobRow.findMany({
        where: { tenant_id: tenantId, entity_id: customerId },
      });
      expect(rows).toHaveLength(2);
      expect(JSON.stringify(rows)).not.toContain(LAST_NAME);
      for (const row of rows) {
        expect(row.normalized_json).toBeNull();
        expect(row.before_snapshot_json).toBeNull();
      }
    },
  };

  it('erases the customer and cleans every personal-data table', async () => {
    const startedAt = new Date();
    await request(app.getHttpServer())
      .post(`/api/customers/${customerId}/erase`)
      .set('Authorization', token)
      .expect(201);

    for (const [table, check] of Object.entries(PERSONAL_DATA_TABLES)) {
      await check().catch((error: unknown) => {
        throw new Error(
          `${table}: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
    }
    // The erasure itself must not copy a number into the append-only log (AUT-4905).
    const log = await prisma.auditLog.findMany({
      where: { tenant_id: tenantId, occurred_at: { gte: startedAt } },
    });
    expect(log.map((row) => row.source)).toContain('GDPR_ERASURE');
    expect(JSON.stringify(log)).not.toContain(MOBILE);
    expect(JSON.stringify(log)).not.toContain(WORK);
  });

  it('leaves other customers and other tenants untouched', async () => {
    const otherBooking = await prisma.workshopBookingRequest.findFirstOrThrow({
      where: { tenant_id: tenantId, id: bookingIds[1] },
    });
    expect(otherBooking.customer_name).toContain(LAST_NAME);
    expect(otherBooking.email).toContain('other-');
    const foreign = await otherPrisma.workshopBookingRequest.findFirstOrThrow({
      where: { tenant_id: otherTenantId, id: otherTenantBookingId },
    });
    expect(foreign.email).toBe(EMAIL);
    const otherRow = await prisma.importJobRow.findFirstOrThrow({
      where: { tenant_id: tenantId, entity_id: otherCustomerId },
    });
    expect(JSON.stringify(otherRow.normalized_json)).toContain(
      `Other${SUFFIX}`,
    );
  });

  it('refuses a new collection call note for the erased customer (AUT-4207)', async () => {
    const response = await request(app.getHttpServer())
      .post(`/api/finance/receivables/customers/${customerId}/contacts`)
      .set('Authorization', token)
      .send({ outcome: 'REACHED', note: 'new note' })
      .expect(409);
    expect(response.body).toMatchObject({ code: 'CUSTOMER_ERASED' });
    const count = await prisma.customerCollectionContact.count({
      where: { tenant_id: tenantId, customer_id: customerId },
    });
    expect(count).toBe(0);
  });

  it('refuses a new signature request for the erased customer with SIGNATURE_CUSTOMER_ERASED', async () => {
    await expect(
      runWithTenantContext(tenantId, () =>
        app.get(SignatureRequestService).create({
          tenantId,
          siteId,
          legalEntityId,
          connectionId,
          kind: 'CUSTOMER_PRIVACY_DECLARATION',
          customerId,
          privacyTemplateVersionId: privacyVersionId,
          channel: 'TABLET',
          documentSha256: 'b'.repeat(64),
        }),
      ),
    ).rejects.toMatchObject({
      response: { code: 'SIGNATURE_CUSTOMER_ERASED' },
    });
    const count = await prisma.signatureRequest.count({
      where: { tenant_id: tenantId, customer_id: customerId },
    });
    expect(count).toBe(1);
  });
});
