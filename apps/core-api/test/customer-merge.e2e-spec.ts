import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestTenant,
  resolveTestMainSiteId,
  seedTestTenantMember,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { sendWhileWorkHoldsTask } from './helpers/workshop-lock-order.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

describe('Customer merge (AUT-2821, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let otherTenant: TestTenantResult;
  let siteId: string;
  let controllerId: string;
  let adminToken: string;
  const roleTokens: Record<string, string> = {};
  let seq = 0;

  const api = () => request(app.getHttpServer());
  const auth = (token = adminToken) => `Bearer ${token}`;
  const preview = (source: string, target: string, token?: string) =>
    api()
      .get(`/api/customers/${source}/merge/preview`)
      .query({ targetCustomerId: target })
      .set('Authorization', auth(token));
  const merge = (
    source: string,
    target: string,
    fieldSources?: Record<string, string>,
    token?: string,
  ) =>
    api()
      .post(`/api/customers/${source}/merge`)
      .set('Authorization', auth(token))
      .send({ targetCustomerId: target, fieldSources });
  const getCustomer = (id: string) =>
    api().get(`/api/customers/${id}`).set('Authorization', auth());

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'aut2821');
    otherTenant = await createTestTenant(basePrisma, 'aut2821b');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    siteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);
    controllerId = (
      await prisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId },
        select: { id: true },
      })
    ).id;
    const authService = app.get(AuthService);
    adminToken = authService.createTestToken({
      sub: tenant.firebaseUid,
      email: tenant.email,
      tenantId: tenant.tenantId,
      role: 'ADMIN',
    });
    for (const role of ['SALES', 'ACCOUNTING', 'TECH'] as const) {
      const user = await basePrisma.user.create({
        data: {
          firebaseUid: `e2e-2821-${role}-${Date.now()}`,
          email: `aut2821-${role}-${Date.now()}@example.com`,
        },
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
        },
      });
      roleTokens[role] = authService.createTestToken({
        sub: user.firebaseUid ?? undefined,
        email: user.email ?? undefined,
        tenantId: tenant.tenantId,
        role,
      });
    }
  });

  afterAll(async () => {
    if (!app) return;
    try {
      for (const created of [tenant, otherTenant]) {
        if (created) {
          await cleanupTestTenantGraph(basePrisma, created.tenantId);
        }
      }
    } finally {
      await teardownTestApp(app, basePrisma);
    }
  });

  async function createCustomer(data: { phone?: string; email?: string } = {}) {
    seq += 1;
    return prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Max',
        last_name: `Mustermann ${seq}`,
        email: `aut2821-${seq}-${Date.now()}@example.com`,
        type: 'PRIVATE',
        ...data,
      },
    });
  }

  async function createInvoice(
    customerId: string,
    total: number,
    extra: { workshop_order_id?: string } = {},
  ) {
    const now = new Date();
    return prisma.invoice.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: customerId,
        legal_entity_id: controllerId,
        site_id: siteId,
        status: 'ISSUED',
        date: now,
        due_date: now,
        total_net: total,
        total_tax: 0,
        total_gross: total,
        snapshot: { customer: { id: customerId, name: 'as issued' } },
        ...extra,
      },
    });
  }

  async function createOrder(customerId: string) {
    seq += 1;
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: customerId,
        make: 'VW',
        model: 'Golf',
        year: 2020,
      },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        order_number: `AUT2821-${seq}`,
        vehicle_id: vehicle.id,
        customer_id: customerId,
        site_id: siteId,
      },
    });
    return { vehicle, order };
  }

  async function createConsent(
    customerId: string,
    status: 'GRANTED' | 'REVOKED',
    recordedAt: Date,
  ) {
    await prisma.customerConsent.create({
      data: {
        tenant_id: tenant.tenantId,
        controller_legal_entity_id: controllerId,
        customer_id: customerId,
        channel: 'PHONE',
        purpose: 'SERVICE_REMINDER',
        status,
        sequence: 1,
        occurred_at: recordedAt,
        recorded_at: recordedAt,
        source: 'PROFILE',
      },
    });
  }

  async function createLegacyOpenItem(customerId: string) {
    const source = { tenant_id: tenant.tenantId, source_system: 'synthetic' };
    const job = await prisma.importJob.create({
      data: {
        ...source,
        entity_type: 'LEGACY_OPEN_ITEM',
        file_name: 'legacy.csv',
        file_sha256: '0'.repeat(64),
        mapping_json: {},
        options_json: {},
        totals_json: {},
      },
    });
    seq += 1;
    const run = await prisma.migrationRun.create({
      data: {
        ...source,
        legal_entity_id: controllerId,
        name: `Migration ${seq}`,
        cutover_date: new Date(),
        manifest_json: {},
        manifest_sha256: '0'.repeat(64),
      },
    });
    return prisma.legacyDocument.create({
      data: {
        ...source,
        legal_entity_id: controllerId,
        site_id: siteId,
        customer_id: customerId,
        external_id: `legacy-${customerId}`,
        doc_type: 'OPEN_ITEM',
        origin: 'PRIOR_SYSTEM',
        doc_no: 'ALT-1',
        doc_date: new Date(),
        currency: 'EUR',
        net_total: 50,
        vat_total: 0,
        gross_total: 50,
        remaining_amount: 50,
        payload_json: {},
        payload_sha256: '0'.repeat(64),
        retain_until: new Date(),
        import_job_id: job.id,
        migration_run_id: run.id,
      },
    });
  }

  async function createPrivacyTemplateVersion(
    customerType: 'PRIVATE' | 'COMPANY',
  ) {
    const template = await prisma.privacyDeclarationTemplate.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: controllerId,
        customer_type: customerType,
      },
    });
    return prisma.privacyDeclarationTemplateVersion.create({
      data: {
        tenant_id: tenant.tenantId,
        template_id: template.id,
        version_number: 1,
        notice_text_version: '1',
        consent_text_version: '1',
        pdf_file_name: 'dse.pdf',
        pdf_size_bytes: 4,
        pdf_sha256: 'a'.repeat(64),
        pdf_bytes: Buffer.from('%PDF'),
      },
    });
  }

  async function createPrivacyReceipt(customerId: string) {
    const version = await createPrivacyTemplateVersion('PRIVATE');
    return prisma.customerPrivacyNoticeReceipt.create({
      data: {
        tenant_id: tenant.tenantId,
        controller_legal_entity_id: controllerId,
        customer_id: customerId,
        template_version_id: version.id,
        notice_text_version: '1',
        notice_sha256: 'a'.repeat(64),
        language: 'de',
        supplied_at: new Date(),
        source: 'SIGNATURE',
        delivery_channel: 'TABLET',
        evidence: {},
      },
    });
  }

  async function createExternalId(customerId: string) {
    const job = await prisma.importJob.create({
      data: {
        tenant_id: tenant.tenantId,
        source_system: 'synthetic',
        entity_type: 'CUSTOMER',
        file_name: 'customers.csv',
        file_sha256: '0'.repeat(64),
        mapping_json: {},
        options_json: {},
        totals_json: {},
      },
    });
    return prisma.externalIdMapping.create({
      data: {
        tenant_id: tenant.tenantId,
        entity_type: 'CUSTOMER',
        source_system: 'synthetic',
        external_id: customerId,
        entity_id: customerId,
        first_seen_import_job_id: job.id,
      },
    });
  }

  it('moves every record to the target, keeps document snapshots and redirects the old link', async () => {
    const source = await createCustomer({ phone: '+43 660 1234567' });
    const target = await createCustomer();
    const { vehicle, order } = await createOrder(source.id);
    const sourceInvoice = await createInvoice(source.id, 120);
    await createInvoice(target.id, 80);
    const salesOrder = await prisma.salesOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        order_number: `SO-2821-${seq}`,
        customer_id: source.id,
        total_amount: 10,
        site_id: siteId,
      },
    });
    const tyreSet = await prisma.tyreSet.create({
      data: {
        tenant_id: tenant.tenantId,
        number: `RS-${seq}`,
        customer_id: source.id,
        site_id: siteId,
        label: 'Winter',
        season: 'WINTER',
      },
    });
    // The source once took the set over and later handed it on (AUT-4161).
    const otherOwner = await createCustomer();
    for (const [from, to] of [
      [otherOwner.id, source.id],
      [source.id, otherOwner.id],
    ]) {
      await prisma.tyreSetEvent.create({
        data: {
          tenant_id: tenant.tenantId,
          tyre_set_id: tyreSet.id,
          event_type: 'OWNER_CHANGED',
          occurred_at: new Date(),
          from_customer_id: from,
          to_customer_id: to,
        },
      });
    }
    const note = await prisma.customerNote.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: source.id,
        body: 'Rückruf',
        retain_until: new Date(Date.now() + 86_400_000),
      },
    });
    const legacy = await createLegacyOpenItem(source.id);
    // The withdrawal is older than the other record's grant and still wins.
    await createConsent(source.id, 'REVOKED', new Date(Date.now() - 60_000));
    await createConsent(target.id, 'GRANTED', new Date(Date.now() - 1_000));

    const before = await preview(source.id, target.id).expect(200);
    expect(before.body.blockedBy).toBeNull();
    expect(before.body.source.counts).toMatchObject({
      vehicles: 1,
      workshopOrders: 1,
      invoices: 1,
      legacyDocuments: 1,
    });
    expect(before.body.defaultFieldSources.phone).toBe('source');

    await merge(source.id, target.id, { email: 'source' }).expect(200);

    const where = { tenant_id: tenant.tenantId, customer_id: target.id };
    expect(await prisma.vehicle.findFirst({ where })).toMatchObject({
      id: vehicle.id,
    });
    expect(await prisma.workshopOrder.findFirst({ where })).toMatchObject({
      id: order.id,
    });
    expect(await prisma.salesOrder.findFirst({ where })).toMatchObject({
      id: salesOrder.id,
    });
    expect(await prisma.tyreSet.findFirst({ where })).toMatchObject({
      id: tyreSet.id,
    });
    const ownerChanges = await prisma.tyreSetEvent.findMany({
      where: { tenant_id: tenant.tenantId, tyre_set_id: tyreSet.id },
    });
    expect(
      ownerChanges.map((e) => [e.from_customer_id, e.to_customer_id]),
    ).toEqual(
      expect.arrayContaining([
        [otherOwner.id, target.id],
        [target.id, otherOwner.id],
      ]),
    );
    expect(await prisma.customerNote.findFirst({ where })).toMatchObject({
      id: note.id,
    });
    expect(await prisma.legacyDocument.findFirst({ where })).toMatchObject({
      id: legacy.id,
    });
    const invoices = await prisma.invoice.findMany({ where });
    expect(
      invoices.reduce((sum, invoice) => sum + Number(invoice.total_gross), 0),
    ).toBe(200);
    expect(
      invoices.find((invoice) => invoice.id === sourceInvoice.id)?.snapshot,
    ).toEqual(sourceInvoice.snapshot);

    const events = await prisma.customerConsent.findMany({
      where,
      orderBy: { sequence: 'asc' },
    });
    expect(events.map((e) => [e.sequence, e.status])).toEqual([
      [1, 'REVOKED'],
      [2, 'GRANTED'],
      [3, 'REVOKED'],
    ]);

    const redirected = await getCustomer(source.id).expect(200);
    expect(redirected.body).toMatchObject({
      id: target.id,
      email: source.email,
      phone: source.phone,
    });
    expect(
      await prisma.customer.findFirst({
        where: { tenant_id: tenant.tenantId, id: source.id },
      }),
    ).toBeNull();

    const audit = await prisma.auditLog.findMany({
      where: { tenant_id: tenant.tenantId, source: 'customer.merge' },
    });
    expect(audit.map((row) => [row.entity_id, row.action]).sort()).toEqual(
      [
        [source.id, 'DELETE'],
        [target.id, 'UPDATE'],
      ].sort(),
    );

    // A later merge of the target carries the older redirect along.
    const final = await createCustomer();
    await merge(target.id, final.id).expect(200);
    const chained = await getCustomer(source.id).expect(200);
    expect(chained.body.id).toBe(final.id);
  });

  it('keeps the numbers of both records, also above the limit (AUT-4905)', async () => {
    const withPhones = async (...numbers: string[]) => {
      const customer = await createCustomer();
      await api()
        .patch(`/api/customers/${customer.id}`)
        .set('Authorization', auth())
        .send({
          phone_numbers: numbers.map((phone) => ({ phone, kind: 'WORK' })),
        })
        .expect(200);
      return customer;
    };
    const source = await withPhones(
      '0664 4905001',
      '0664 4905002',
      '0664 4905003',
    );
    const target = await withPhones(
      '0316 4905001',
      '0316 4905002',
      '0316 4905003',
    );
    const expected = [
      '0316 4905001',
      '0664 4905001',
      '0316 4905002',
      '0316 4905003',
      '0664 4905002',
      '0664 4905003',
    ];
    const numbers = (list: Array<{ phone: string }>) =>
      list.map((entry) => entry.phone);

    const shown = await preview(source.id, target.id).expect(200);
    expect(numbers(shown.body.phones)).toEqual(expected);
    expect(shown.body.phoneLimit).toBe(5);

    const earlier = await prisma.auditLog.findMany({
      where: { tenant_id: tenant.tenantId, entity_id: target.id },
      select: { id: true },
    });
    await merge(source.id, target.id).expect(200);

    const merged = await getCustomer(target.id).expect(200);
    expect(numbers(merged.body.phone_numbers)).toEqual(expected);
    const log = JSON.stringify(
      await prisma.auditLog.findMany({
        where: {
          tenant_id: tenant.tenantId,
          entity_id: target.id,
          id: { notIn: earlier.map((row) => row.id) },
        },
      }),
    );
    expect(log).toContain('further_phones');
    expect(log).not.toContain('4905002');
  });

  it('moves customer and invoice recipient of a delivery (AUT-4530)', async () => {
    const source = await createCustomer();
    const target = await createCustomer();
    const other = await createCustomer();
    const user = await basePrisma.user.findFirstOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
    });
    // One bought by the source, one only invoiced to it.
    const deliver = async (customerId: string, recipientId: string) => {
      const number = randomUUID();
      const order = await prisma.salesOrder.create({
        data: {
          tenant_id: tenant.tenantId,
          order_number: `SO-${number}`,
          customer_id: customerId,
          bill_to_customer_id: recipientId,
          total_amount: 10,
          site_id: siteId,
          status: 'DELIVERED',
        },
      });
      return prisma.salesDelivery.create({
        data: {
          tenant_id: tenant.tenantId,
          legal_entity_id: controllerId,
          site_id: siteId,
          sales_order_id: order.id,
          customer_id: customerId,
          recipient_customer_id: recipientId,
          delivery_number: `LS-${number}`,
          delivery_date: new Date(`${viennaToday()}T00:00:00.000Z`),
          delivered_at: new Date(),
          delivered_by_user_id: user.id,
          idempotency_key: number,
        },
      });
    };
    const bought = await deliver(source.id, source.id);
    const billed = await deliver(other.id, source.id);

    await merge(source.id, target.id).expect(200);

    const parties = async (id: string) => {
      const row = await prisma.salesDelivery.findFirstOrThrow({
        where: { id, tenant_id: tenant.tenantId },
      });
      return [row.customer_id, row.recipient_customer_id];
    };
    expect(await parties(bought.id)).toEqual([target.id, target.id]);
    expect(await parties(billed.id)).toEqual([other.id, target.id]);
  });

  it('waits for work on a task of the source without holding its order', async () => {
    const source = await createCustomer();
    const target = await createCustomer();
    const { order } = await createOrder(source.id);
    const task = await prisma.workshopTask.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_order_id: order.id,
        title: 'Service',
        payer_customer_id: source.id,
      },
    });

    const response = await sendWhileWorkHoldsTask(
      {
        prisma: basePrisma,
        tenantPrisma: prisma,
        tenantId: tenant.tenantId,
        workshopOrderId: order.id,
      },
      () => merge(source.id, target.id),
    );

    expect(response.status).toBe(200);
    const moved = await prisma.workshopTask.findFirstOrThrow({
      where: { id: task.id },
    });
    expect(moved.payer_customer_id).toBe(target.id);
  });

  it('folds consent bookkeeping, dunning blocks, receipts and import ids into the target', async () => {
    const source = await createCustomer();
    const target = await createCustomer();
    const address = {
      tenant_id: tenant.tenantId,
      channel: 'EMAIL' as const,
      encrypted_address: 'v1:test',
      address_fingerprint: `fp-${source.id}`,
    };
    const points = await Promise.all(
      [source, target].map((customer) =>
        prisma.customerContactPoint.create({
          data: { ...address, customer_id: customer.id },
        }),
      ),
    );
    await prisma.customerConsent.create({
      data: {
        tenant_id: tenant.tenantId,
        controller_legal_entity_id: controllerId,
        customer_id: source.id,
        contact_point_id: points[0].id,
        channel: 'EMAIL',
        purpose: 'NEWSLETTER',
        status: 'GRANTED',
        sequence: 1,
        occurred_at: new Date(),
        source: 'PROFILE',
      },
    });
    for (const [customer, processing_status] of [
      [source, 'RESTRICTED'],
      [target, 'ACTIVE'],
    ] as const) {
      await prisma.customerCommunicationState.create({
        data: {
          tenant_id: tenant.tenantId,
          controller_legal_entity_id: controllerId,
          customer_id: customer.id,
          processing_status,
        },
      });
      await prisma.customerDunningBlock.create({
        data: {
          tenant_id: tenant.tenantId,
          customer_id: customer.id,
          reason: 'COMPLAINT',
          block_until: customer === source ? null : new Date(),
        },
      });
    }
    const receipt = await createPrivacyReceipt(source.id);
    const mapping = await createExternalId(source.id);

    await merge(source.id, target.id).expect(200);

    const where = { tenant_id: tenant.tenantId, customer_id: target.id };
    const kept = await prisma.customerContactPoint.findMany({ where });
    expect(kept.map((point) => point.id)).toEqual([points[1].id]);
    expect(await prisma.customerConsent.findFirst({ where })).toMatchObject({
      contact_point_id: points[1].id,
    });
    const states = await prisma.customerCommunicationState.findMany({ where });
    expect(states.map((state) => state.processing_status)).toEqual([
      'RESTRICTED',
    ]);
    const blocks = await prisma.customerDunningBlock.findMany({ where });
    expect(blocks.map((block) => block.block_until)).toEqual([null]);
    expect(
      await prisma.customerPrivacyNoticeReceipt.findFirst({ where }),
    ).toMatchObject({ id: receipt.id });
    expect(
      await prisma.externalIdMapping.findFirst({
        where: { tenant_id: tenant.tenantId, id: mapping.id },
      }),
    ).toMatchObject({ entity_id: target.id });
  });

  it('keeps legacy documents write-once without a recorded merge', async () => {
    const owner = await createCustomer();
    const other = await createCustomer();
    const legacy = await createLegacyOpenItem(owner.id);
    await expect(
      prisma.legacyDocument.updateMany({
        where: { tenant_id: tenant.tenantId, id: legacy.id },
        data: { customer_id: other.id },
      }),
    ).rejects.toThrow(/write-once/);
  });

  it('refuses self, unknown and foreign-tenant targets with stable codes', async () => {
    const source = await createCustomer();
    const self = await merge(source.id, source.id).expect(400);
    expect(self.body.code).toBe('CUSTOMER_MERGE_SAME');
    const foreign = await createTenantAwarePrisma(
      basePrisma,
      otherTenant.tenantId,
    ).customer.create({
      data: {
        tenant_id: otherTenant.tenantId,
        first_name: 'Fremd',
        last_name: 'Kunde',
      },
    });
    const res = await merge(source.id, foreign.id).expect(404);
    expect(res.body.code).toBe('CUSTOMER_NOT_FOUND');
    await getCustomer(source.id).expect(200);
  });

  it('moves nothing when both are invoiced for the same order', async () => {
    const source = await createCustomer();
    const target = await createCustomer();
    const { order } = await createOrder(source.id);
    await createInvoice(source.id, 10, { workshop_order_id: order.id });
    await createInvoice(target.id, 20, { workshop_order_id: order.id });
    const shown = await preview(source.id, target.id).expect(200);
    expect(shown.body.blockedBy).toBe('CUSTOMER_MERGE_INVOICE_CONFLICT');
    const res = await merge(source.id, target.id).expect(409);
    expect(res.body.code).toBe('CUSTOMER_MERGE_INVOICE_CONFLICT');
    const kept = await getCustomer(source.id).expect(200);
    expect(kept.body).toMatchObject({ id: source.id, email: source.email });
  });

  it('previews only the compared master data, without custom fields', async () => {
    const source = await createCustomer();
    const target = await createCustomer();
    await prisma.customer.updateMany({
      where: { tenant_id: tenant.tenantId, id: source.id },
      data: { custom_fields: { privacyObjection: true, mailStop: true } },
    });
    const shown = await preview(source.id, target.id).expect(200);
    expect(shown.body.source.customer).toMatchObject({ id: source.id });
    expect(shown.body.source.customer).not.toHaveProperty('custom_fields');
    expect(shown.body.target.customer).not.toHaveProperty('custom_fields');
  });

  it('refuses when both have an open privacy signature request', async () => {
    const source = await createCustomer();
    const target = await createCustomer();
    const version = await createPrivacyTemplateVersion('COMPANY');
    const connection = await prisma.autosignConnection.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: controllerId,
        base_url: 'https://autosign.example.com',
        api_user_id: 'acp',
        api_key_envelope: 'envelope:test',
      },
    });
    for (const [index, customer] of [source, target].entries()) {
      await prisma.signatureRequest.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: siteId,
          legal_entity_id: controllerId,
          connection_id: connection.id,
          kind: 'CUSTOMER_PRIVACY_DECLARATION',
          privacy_template_version_id: version.id,
          customer_id: customer.id,
          channel: 'TABLET',
          external_folder_id: `merge-folder-${index}`,
          document_sha256: 'a'.repeat(64),
        },
      });
    }
    const res = await merge(source.id, target.id).expect(409);
    expect(res.body.code).toBe('CUSTOMER_MERGE_OPEN_SIGNATURE');
    await getCustomer(source.id).expect(200);
  });

  it('refuses an erased customer', async () => {
    const source = await createCustomer();
    const target = await createCustomer();
    await api()
      .post(`/api/customers/${source.id}/erase`)
      .set('Authorization', auth())
      .send({})
      .expect(201);
    const res = await merge(source.id, target.id).expect(409);
    expect(res.body.code).toBe('CUSTOMER_MERGE_ERASED');
  });

  it.each(['ACCOUNTING', 'TECH'])('answers 403 for %s', async (role) => {
    const source = await createCustomer();
    const target = await createCustomer();
    await preview(source.id, target.id, roleTokens[role]).expect(403);
    await merge(source.id, target.id, undefined, roleTokens[role]).expect(403);
  });

  it('lets SALES merge', async () => {
    const source = await createCustomer();
    const target = await createCustomer();
    await merge(source.id, target.id, undefined, roleTokens.SALES).expect(200);
  });
});
