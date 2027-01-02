import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { ERASED_BOOKING_EMAIL } from '../src/custom-fields/customer-erasure-residue.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  seedTestTenantMember,
  TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

const OLD_DOCUMENTS = 350;
const day = new Date();

/** One customer with a record in each section that AUT-4414 adds. */
async function seedCustomer(prisma: PrismaService, tenant: TestTenantResult) {
  const tenant_id = tenant.tenantId;
  const db = createTenantAwarePrisma(prisma, tenant_id);
  const site = await db.site.findFirstOrThrow({ where: { tenant_id } });
  const customer = await db.customer.create({
    data: {
      tenant_id,
      first_name: 'Erika',
      last_name: `Muster-${tenant_id}`,
      email: `erika-4414-${tenant_id}@example.com`,
    },
  });
  const vehicle = await db.vehicle.create({
    data: {
      tenant_id,
      customer_id: customer.id,
      make: 'VW',
      model: 'Golf',
      year: 2020,
    },
  });

  const job = await db.importJob.create({
    data: {
      tenant_id,
      entity_type: 'CUSTOMER',
      source_system: 'legacy-dms',
      file_name: 'history.csv',
      file_sha256: '0'.repeat(64),
      mapping_json: {},
      options_json: {},
      totals_json: {},
    },
  });
  const documents = Array.from({ length: OLD_DOCUMENTS }, (_, index) => ({
    id: crypto.randomUUID(),
    tenant_id,
    customer_id: customer.id,
    source_system: 'legacy-dms',
    external_id: `OLD-${index}`,
    doc_type: 'INVOICE' as const,
    origin: 'PRIOR_SYSTEM' as const,
    doc_no: `OLD-${index}`,
    doc_date: day,
    currency: 'EUR',
    net_total: 10,
    vat_total: 2,
    gross_total: 12,
    payload_json: { source_row: { purchase_cost: 'INTERNAL-COST' } },
    payload_sha256: '0'.repeat(64),
    retain_until: day,
    import_job_id: job.id,
  }));
  await db.legacyDocument.createMany({ data: documents });
  await db.legacyDocumentLine.createMany({
    data: documents.map((document) => ({
      tenant_id,
      legacy_document_id: document.id,
      line_no: 1,
      line_type: 'PART' as const,
      code: 'P1',
      description: 'Ölfilter',
      quantity: 1,
      unit_price: 10,
      net: 10,
      vat_rate: 20,
      payload_json: { quantity: '1.000', net: '10.00' },
    })),
  });

  const invoice = await db.invoice.create({
    data: {
      tenant_id,
      site_id: site.id,
      legal_entity_id: site.legal_entity_id,
      customer_id: customer.id,
      status: 'FINALIZED',
      invoice_number: `RE-4414-${tenant_id}`,
      due_date: new Date(),
      total_net: 100,
      total_tax: 20,
      total_gross: 120,
    },
  });
  await db.creditNote.create({
    data: {
      tenant_id,
      site_id: site.id,
      legal_entity_id: site.legal_entity_id,
      original_invoice_id: invoice.id,
      date: new Date(),
      reason: 'Kulanz',
    },
  });
  await db.payment.create({
    data: {
      tenant_id,
      site_id: site.id,
      legal_entity_id: site.legal_entity_id,
      invoice_id: invoice.id,
      status: 'SETTLED',
      method: 'CASH',
      amount: 120,
      currency: 'EUR',
      idempotency_key: `4414-${tenant_id}`,
      request_hash: '4414',
    },
  });
  await db.invoiceWriteOff.create({
    data: {
      tenant_id,
      site_id: site.id,
      legal_entity_id: site.legal_entity_id,
      invoice_id: invoice.id,
      reason: 'INSOLVENCY',
      amount: 60,
      net: 50,
      tax: 10,
      tax_lines: [],
      fee_amount: 5,
      booked_on: new Date(),
      uncollectible_on: new Date(),
      evidence_file_name: 'edikt.pdf',
      evidence_bucket: 'INTERNAL-BUCKET',
      evidence_key: 'INTERNAL-EVIDENCE-KEY',
    },
  });
  await db.tyreSet.create({
    data: {
      tenant_id,
      site_id: site.id,
      customer_id: customer.id,
      vehicle_id: vehicle.id,
      number: `R-4414-${Date.now()}`,
      label: 'Winterreifen',
      season: 'WINTER',
    },
  });
  await db.vehiclePurchase.create({
    data: {
      tenant_id,
      site_id: site.id,
      purchase_number: 'AK-4414',
      seller_type: 'CUSTOMER',
      customer_id: customer.id,
      make: 'Opel',
      model: 'Corsa',
      year: 2015,
      purchase_price: 4000,
    },
  });
  // Bought from a company, owned by this customer before: the price was not paid to the customer.
  await db.vehiclePurchase.create({
    data: {
      tenant_id,
      site_id: site.id,
      purchase_number: 'AK-4414-PREV',
      seller_type: 'VENDOR',
      previous_owner_customer_id: customer.id,
      previous_plate: 'W-PREV1',
      make: 'Opel',
      model: 'Astra',
      year: 2016,
      purchase_price: 5432.1,
    },
  });
  await db.vehicleSale.create({
    data: {
      tenant_id,
      site_id: site.id,
      sale_number: 'VK-4414',
      vehicle_id: vehicle.id,
      customer_id: customer.id,
      sale_price: 9000,
      cost_basis_snapshot: 7654.32,
      purchase_price_snapshot: 7000,
      margin_vat_snapshot: 333.33,
    },
  });
  return { db, customerId: customer.id };
}

describe('Art. 15 export of linked records (AUT-4414 e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenants: TestTenantResult[];
  let adminToken: string;
  let salesToken: string;
  let customerId: string;
  let otherCustomerId: string;
  let emptyCustomerId: string;
  let db: PrismaService;
  let siteId: string;
  let appointmentTypeId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    prisma = app.get(PrismaService);
    const authService = app.get(AuthService);

    tenants = [
      await createTestTenant(prisma, 'aut4414'),
      await createTestTenant(prisma, 'aut4414-other'),
    ];
    adminToken = createTestAuthToken(authService, tenants[0], {
      role: 'ADMIN',
    });
    const salesUser = await prisma.user.create({
      data: {
        firebaseUid: `e2e-sales-4414-${tenants[0].tenantId}`,
        email: `sales-4414-${tenants[0].tenantId}@example.com`,
      },
    });
    await seedTestTenantMember(prisma, {
      tenantId: tenants[0].tenantId,
      userId: salesUser.id,
      role: 'SALES',
    });
    salesToken = createTestAuthToken(authService, tenants[0], {
      sub: salesUser.firebaseUid ?? undefined,
      email: salesUser.email ?? undefined,
      role: 'SALES',
    });
    const seeded = await seedCustomer(prisma, tenants[0]);
    customerId = seeded.customerId;
    db = seeded.db;
    const tenant_id = tenants[0].tenantId;
    siteId = (await db.site.findFirstOrThrow({ where: { tenant_id } })).id;
    appointmentTypeId = (
      await db.workshopAppointmentType.create({
        data: {
          tenant_id,
          name: 'Service',
          default_duration_minutes: 60,
        },
      })
    ).id;
    otherCustomerId = (await seedCustomer(prisma, tenants[1])).customerId;
    emptyCustomerId = (
      await seeded.db.customer.create({
        data: {
          tenant_id: tenants[0].tenantId,
          first_name: 'Lea',
          last_name: 'Leer',
        },
      })
    ).id;
  });

  afterAll(async () => {
    for (const { tenantId } of tenants) {
      await createTenantAwarePrisma(prisma, tenantId).payment.deleteMany({});
      await createTenantAwarePrisma(
        prisma,
        tenantId,
      ).notificationOutbox.deleteMany({});
      await cleanupTestTenantGraph(prisma, tenantId);
    }
    await teardownTestApp(app);
  });

  const seedContact = (first_name: string, last_name: string) =>
    db.customer.create({
      data: {
        tenant_id: tenants[0].tenantId,
        first_name,
        last_name,
        email: `${first_name.toLowerCase()}-4414-${tenants[0].tenantId}@example.com`,
      },
    });

  const seedOrder = async (
    customer_id: string,
    extra: {
      online_booking_request_id?: string;
      callback_phone?: string;
      notes?: string;
    },
  ) => {
    const tenant_id = tenants[0].tenantId;
    const vehicle = await db.vehicle.create({
      data: { tenant_id, customer_id, make: 'VW', model: 'Up', year: 2021 },
    });
    return db.workshopOrder.create({
      data: {
        tenant_id,
        site_id: siteId,
        order_number: `WO-4414-${crypto.randomUUID().slice(0, 8)}`,
        customer_id,
        vehicle_id: vehicle.id,
        ...extra,
      },
    });
  };

  const seedRequest = (data: {
    customer_name: string;
    email: string;
    plate: string;
    phone?: string;
    attached_order_id?: string;
  }) =>
    db.workshopBookingRequest.create({
      data: {
        tenant_id: tenants[0].tenantId,
        site_id: siteId,
        appointment_type_id: appointmentTypeId,
        email_normalized: data.email,
        plate_normalized: data.plate.replace('-', ''),
        locale: 'de',
        pending_expires_at: new Date(Date.now() + 86_400_000),
        ...data,
      },
    });

  const seedMail = (
    recipient_email: string,
    data: {
      body: string;
      workshop_order_id?: string;
      source_entity_type?: string;
      source_entity_id?: string;
    },
  ) =>
    db.notificationOutbox.create({
      data: {
        tenant_id: tenants[0].tenantId,
        event_type: 'WORKSHOP_ORDER_READY',
        channel: 'EMAIL',
        recipient_kind: 'CUSTOMER',
        recipient_email,
        idempotency_key: crypto.randomUUID(),
        ...data,
      },
    });

  const art15 = (id: string, token = adminToken) =>
    request(app.getHttpServer())
      .get(`/api/customers/${id}/art15-export`)
      .set('Authorization', `Bearer ${token}`);

  it('WHEN the customer has old documents, a credit note, a payment, tyres and car deals THEN all are exported', async () => {
    const { body } = await art15(customerId).expect(200);

    expect(body.legacy_documents).toHaveLength(OLD_DOCUMENTS);
    expect(body.legacy_documents[0].jobs[0].lines[0]).toMatchObject({
      description: 'Ölfilter',
      net: '10.00',
    });
    expect(body.credit_notes).toEqual([
      expect.objectContaining({ reason: 'Kulanz' }),
    ]);
    expect(body.payments).toEqual([
      expect.objectContaining({ method: 'CASH' }),
    ]);
    expect(body.tyre_sets).toEqual([
      expect.objectContaining({ label: 'Winterreifen' }),
    ]);
    expect(body.vehicle_purchases).toEqual([
      expect.objectContaining({
        customer_role: 'SELLER',
        purchase_number: 'AK-4414',
      }),
      expect.objectContaining({
        customer_role: 'PREVIOUS_OWNER',
        purchase_number: 'AK-4414-PREV',
        previous_plate: 'W-PREV1',
      }),
    ]);
    expect(body.vehicle_sales).toEqual([
      expect.objectContaining({ sale_number: 'VK-4414' }),
    ]);
  });

  it('WHEN a receivable of the customer was written off THEN the export names it without storage data (AUT-4237)', async () => {
    const { body, text } = await art15(customerId).expect(200);

    expect(body.invoice_write_offs).toEqual([
      expect.objectContaining({
        reason: 'INSOLVENCY',
        amount: '60',
        net: '50',
        tax: '10',
        fee_amount: '5',
        booked_on: expect.any(String),
        uncollectible_on: expect.any(String),
        reversed_on: null,
        evidence_file_name: 'edikt.pdf',
      }),
    ]);
    expect(text).not.toContain('INTERNAL-EVIDENCE-KEY');
    expect(text).not.toContain('INTERNAL-BUCKET');
  });

  it('WHEN an invoice was sent to a typed address THEN the export names the delivery and the address', async () => {
    const invoice = await db.invoice.findFirstOrThrow({
      where: { tenant_id: tenants[0].tenantId, customer_id: customerId },
      select: { id: true, invoice_number: true },
    });
    await db.invoiceDelivery.create({
      data: {
        tenant_id: tenants[0].tenantId,
        invoice_id: invoice.id,
        channel: 'EMAIL',
        state: 'SENT',
        recipient_email: 'typed-once-4414@example.com',
        request_key: crypto.randomUUID(),
      },
    });

    const { body } = await art15(customerId).expect(200);

    expect(body.invoice_deliveries).toEqual([
      expect.objectContaining({
        invoice: { invoice_number: invoice.invoice_number },
        channel: 'EMAIL',
        state: 'SENT',
        recipient_email: 'typed-once-4414@example.com',
        createdAt: expect.any(String),
      }),
    ]);
  });

  it('WHEN the car sale has internal cost figures THEN the export leaves them out', async () => {
    const { text } = await art15(customerId).expect(200);

    for (const secret of [
      'INTERNAL-COST',
      'cost_basis',
      'purchase_price_snapshot',
      'margin_vat',
      '7654.32',
      '5432.1',
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it('WHEN the customer has no linked records THEN every new section is empty', async () => {
    const { body } = await art15(emptyCustomerId).expect(200);

    for (const section of [
      'legacy_documents',
      'credit_notes',
      'payments',
      'invoice_write_offs',
      'tyre_sets',
      'vehicle_purchases',
      'vehicle_sales',
      'booking_requests',
      'invoice_deliveries',
    ]) {
      expect(body[section]).toEqual([]);
    }
  });

  it('WHEN a request from a shared mailbox became another customer’s order THEN it and its mail stay out', async () => {
    const shared = await seedContact('Anna', 'Geteilt');
    const other = await seedContact('Bernd', 'Fremd');
    const request = await seedRequest({
      customer_name: 'Bernd Fremd',
      email: shared.email!,
      plate: 'W-FREMD1',
    });
    const order = await seedOrder(other.id, {
      online_booking_request_id: request.id,
    });
    await seedMail(shared.email!, {
      source_entity_type: 'WorkshopBookingRequest',
      source_entity_id: request.id,
      workshop_order_id: order.id,
      body: 'Hallo Bernd Fremd',
    });

    const { body, text } = await art15(shared.id).expect(200);

    expect(body.booking_requests).toEqual([]);
    expect(body.emails).toEqual([]);
    expect(text).not.toContain('Bernd');
    expect(text).not.toContain('W-FREMD1');
  });

  it('WHEN two customers share the address THEN a mail known only by address is in neither export (AUT-4311)', async () => {
    const first = await seedContact('Gemeinsam', 'Erste');
    await seedMail(first.email!, { body: 'Nur an die Adresse' });
    const alone = await art15(first.id).expect(200);
    expect(alone.body.emails).toEqual([
      expect.objectContaining({ body: 'Nur an die Adresse' }),
    ]);

    const second = await seedContact('Gemeinsam', 'Zweite');
    await db.customer.update({
      where: { id: second.id },
      data: { email: first.email },
    });

    for (const id of [first.id, second.id]) {
      const { body } = await art15(id).expect(200);
      expect(body.emails).toEqual([]);
    }
  });

  it('WHEN another person’s request is attached to the customer’s order THEN their contact data stays out', async () => {
    const owner = await seedContact('Carla', 'Besitzer');
    const order = await seedOrder(owner.id, {
      callback_phone: '+43 660 7777777',
      notes:
        'Online-Buchungsanfrage: Service · Angefragt von Doris Anfrage · +43 660 7777777',
    });
    const request = await seedRequest({
      customer_name: 'Doris Anfrage',
      email: 'doris-4414@example.com',
      phone: '+43 660 7777777',
      plate: 'W-CARLA1',
      attached_order_id: order.id,
    });
    await seedMail('doris-4414@example.com', {
      source_entity_type: 'WorkshopBookingRequest',
      source_entity_id: request.id,
      workshop_order_id: order.id,
      body: 'Hallo Doris Anfrage',
    });
    await seedMail(owner.email!, {
      workshop_order_id: order.id,
      body: 'Ihr Termin: https://app.example.com/approve/SECRET-TOKEN',
    });

    const { body, text } = await art15(owner.id).expect(200);

    expect(body.booking_requests).toEqual([
      expect.objectContaining({
        id: request.id,
        plate: 'W-CARLA1',
        requester_withheld: true,
      }),
    ]);
    expect(body.emails).toEqual([
      expect.objectContaining({ body: 'Ihr Termin: [link]' }),
    ]);
    for (const secret of ['Doris', 'doris-4414', '7777777', 'SECRET-TOKEN']) {
      expect(text).not.toContain(secret);
    }

    // Retention or erasure anonymises the request; the number on the order stays behind.
    await db.workshopBookingRequest.update({
      where: { id: request.id },
      data: {
        customer_name: 'Anonymisiert',
        email: ERASED_BOOKING_EMAIL,
        email_normalized: ERASED_BOOKING_EMAIL,
        phone: null,
        anonymized_at: new Date(),
      },
    });
    const anonymised = await art15(owner.id).expect(200);
    expect(anonymised.text).not.toContain('7777777');
    expect(anonymised.text).not.toContain('Doris');
  });

  it('WHEN the customer books with a new phone number THEN request, callback number and mail are exported', async () => {
    const customer = await seedContact('Max', 'Muster');
    const request = await seedRequest({
      customer_name: 'Max Muster',
      email: customer.email!,
      phone: '+43 664 1234567',
      plate: 'W-MAX1',
    });
    const order = await seedOrder(customer.id, {
      online_booking_request_id: request.id,
      callback_phone: '+43 664 1234567',
    });
    await seedMail(customer.email!, {
      source_entity_type: 'WorkshopBookingRequest',
      source_entity_id: request.id,
      workshop_order_id: order.id,
      body: 'Termin bestätigt',
    });

    const { body } = await art15(customer.id).expect(200);

    expect(body.booking_requests).toEqual([
      expect.objectContaining({
        customer_name: 'Max Muster',
        email: customer.email,
        phone: '+43 664 1234567',
      }),
    ]);
    expect(body.workshop_orders).toEqual([
      expect.objectContaining({ callback_phone: '+43 664 1234567' }),
    ]);
    expect(body.emails).toEqual([
      expect.objectContaining({ body: 'Termin bestätigt' }),
    ]);
  });

  it('WHEN the customer’s own request is on another customer’s order THEN request and mails are exported', async () => {
    const requester = await seedContact('Hanna', 'Anfragt');
    const owner = await seedContact('Ida', 'Fahrzeug');
    const order = await seedOrder(owner.id, {
      notes: 'Interne Notiz zu Ida',
    });
    const request = await seedRequest({
      customer_name: 'Hanna Anfragt',
      email: requester.email!,
      phone: '+43 660 5555555',
      plate: 'W-IDA1',
      attached_order_id: order.id,
    });
    for (const body of ['Termin bestätigt', 'Termin abgesagt']) {
      await seedMail(requester.email!, {
        source_entity_type: 'WorkshopBookingRequest',
        source_entity_id: request.id,
        workshop_order_id: order.id,
        body,
      });
    }

    const { body, text } = await art15(requester.id).expect(200);

    expect(body.booking_requests).toEqual([
      expect.objectContaining({
        customer_name: 'Hanna Anfragt',
        phone: '+43 660 5555555',
        plate: 'W-IDA1',
      }),
    ]);
    expect(body.emails).toHaveLength(2);
    expect(body.workshop_orders).toEqual([]);
    expect(text).not.toContain('Fahrzeug');
    expect(text).not.toContain('Interne Notiz');
  });

  it('WHEN a request has no order THEN details show only under the customer’s own name', async () => {
    const holder = await seedContact('Emil', 'Selbst');
    await seedRequest({
      customer_name: 'Emil Selbst',
      email: holder.email!,
      plate: 'W-EMIL1',
    });
    await seedRequest({
      customer_name: 'Frida Mitbewohnerin',
      email: holder.email!,
      plate: 'W-FRIDA1',
    });

    const { body, text } = await art15(holder.id).expect(200);

    expect(body.booking_requests).toHaveLength(2);
    expect(text).toContain('W-EMIL1');
    expect(text).not.toContain('Frida');
    expect(text).not.toContain('W-FRIDA1');
  });

  it('WHEN the customer was imported and got mails THEN mails, import rows and old numbers are exported', async () => {
    const contact = await seedContact('Gustav', 'Import');
    const tenant_id = tenants[0].tenantId;
    const job = await db.importJob.findFirstOrThrow({ where: { tenant_id } });
    await db.importJobRow.create({
      data: {
        tenant_id,
        import_job_id: job.id,
        row_no: 1,
        action: 'CREATE',
        external_id: 'ALT-77',
        entity_id: contact.id,
        normalized_json: {
          last_name: 'Import',
          email: null,
          email_match: { name: 'Hans Anderer', email: contact.email },
        },
      },
    });
    await db.externalIdMapping.create({
      data: {
        tenant_id,
        entity_type: 'CUSTOMER',
        source_system: 'legacy-dms',
        external_id: 'ALT-77',
        entity_id: contact.id,
        first_seen_import_job_id: job.id,
      },
    });
    await seedMail(contact.email!, { body: 'Guten Tag Gustav' });

    const { body, text } = await art15(contact.id).expect(200);

    expect(body.import_rows).toEqual([
      expect.objectContaining({
        normalized_json: { last_name: 'Import', email: contact.email },
      }),
    ]);
    expect(body.external_ids).toEqual([
      expect.objectContaining({ external_id: 'ALT-77' }),
    ]);
    expect(body.emails).toEqual([
      expect.objectContaining({ body: 'Guten Tag Gustav' }),
    ]);
    expect(text).not.toContain('Hans Anderer');
  });

  it('WHEN a call about a loan was noted THEN time and note are exported (AUT-3999)', async () => {
    const contact = await seedContact('Lena', 'Leih');
    const tenant_id = tenants[0].tenantId;
    const vehicle = await db.vehicle.create({
      data: { tenant_id, make: 'VW', model: 'Polo', year: 2022 },
    });
    const loaner = await db.loanerVehicle.create({
      data: {
        tenant_id,
        site_id: siteId,
        vehicle_id: vehicle.id,
        display_name: 'Ersatz 4414',
      },
    });
    await db.loanerBooking.create({
      data: {
        tenant_id,
        loaner_vehicle_id: loaner.id,
        customer_id: contact.id,
        planned_from: day,
        planned_to: day,
        contacted_at: day,
        contact_note: 'Kommt um 17 Uhr',
      },
    });

    const { body } = await art15(contact.id).expect(200);

    expect(body.loaner_bookings).toEqual([
      expect.objectContaining({
        contacted_at: day.toISOString(),
        contact_note: 'Kommt um 17 Uhr',
      }),
    ]);
  });

  it('WHEN the customer belongs to another tenant THEN the export is 404', async () => {
    await art15(otherCustomerId).expect(404);
  });

  it('WHEN a SALES user asks for the export THEN it is 403', async () => {
    await art15(customerId, salesToken).expect(403);
  });
});
