import { createE2eApp } from './helpers/e2e-suite.js';
import { countDbStatements } from './helpers/db-statement-counter.js';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { Prisma, TenantMemberRole } from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import { CreditNotePdfService } from '../src/credit-notes/credit-note-pdf.service.js';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SystemPrismaService } from '../src/prisma/system-prisma.service.js';
import {
  createTestAuthToken,
  createTestTenant,
  createTenantAwarePrisma,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';
import { backdateIssuedInvoice } from './invoice-date-test-utils.js';

describe('Legal invoicing credit notes (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let systemPrisma: SystemPrismaService;
  let tenantPrisma: PrismaService;
  let authService: AuthService;
  let tenant: TestTenantResult;
  let authToken: string;
  let siteId: string;
  let customerId: string;
  let catalogItemId: string;
  const createdMemberIds: string[] = [];
  const createdDemoAccessRequestIds: string[] = [];

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });

    prisma = app.get<PrismaService>(PrismaService);
    systemPrisma = app.get(SystemPrismaService);
    authService = app.get<AuthService>(AuthService);

    tenant = await createTestTenant(prisma, 'aut302');
    tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    authToken = createTestAuthToken(authService, tenant);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);

    await prisma.$executeRawUnsafe(`
      TRUNCATE TABLE
        "credit_note_items",
        "credit_notes",
        "credit_note_sequences",
        "inventory_transactions",
        "inventory_stocks",
        "invoice_items",
        "invoices",
        "invoice_sequences",
        "sales_order_items",
        "sales_orders"
      CASCADE;
    `);

    await seedReadySellerAndAccountingProfile(prisma, tenant.tenantId);
    const customer = await seedInvoiceReadyCustomer(prisma, tenant.tenantId);
    customerId = customer.id;

    const catalogItem = await tenantPrisma.catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: `AUT302-${Date.now()}`,
        name: 'Oil Filter',
        cost_price: 5,
        retail_price: 12,
      },
    });
    catalogItemId = catalogItem.id;

    const location = await tenantPrisma.storageLocation.create({
      data: {
        tenant_id: tenant.tenantId,
        code: `LOC-${Date.now()}`,
        name: 'Warehouse',
        type: 'warehouse',
        site_id: siteId,
      },
    });
    await tenantPrisma.inventoryStock.create({
      data: {
        tenant_id: tenant.tenantId,
        catalog_item_id: catalogItemId,
        site_id: siteId,
        location_id: location.id,
        quantity_on_hand: 500,
      },
    });
  });

  afterAll(async () => {
    if (createdMemberIds.length > 0) {
      await systemPrisma.landingDemoSignInGrant.deleteMany({
        where: { user_id: { in: createdMemberIds } },
      });
    }
    if (createdDemoAccessRequestIds.length > 0) {
      await systemPrisma.landingDemoAccessRequest.deleteMany({
        where: { id: { in: createdDemoAccessRequestIds } },
      });
    }
    // siteMemberBearer leaves users with memberships and an active site. Remove them so later
    // specs in the same DB do not inherit a user whose active site has no membership (FK fails).
    if (createdMemberIds.length > 0) {
      await tenantPrisma.siteMembership.deleteMany({
        where: { user_id: { in: createdMemberIds } },
      });
      await tenantPrisma.tenantMember.deleteMany({
        where: { user_id: { in: createdMemberIds } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: createdMemberIds } },
      });
    }
    await tenantPrisma.creditNoteItem.deleteMany();
    await tenantPrisma.creditNote.deleteMany();
    await tenantPrisma.creditNoteSequence.deleteMany();
    await tenantPrisma.invoiceItem.deleteMany();
    await tenantPrisma.invoice.deleteMany();
    await tenantPrisma.invoiceSequence.deleteMany();
    await tenantPrisma.salesOrderItem.deleteMany();
    await tenantPrisma.salesOrder.deleteMany();
    await teardownTestApp(app, prisma);
  });

  /** Fakes only the wall clock (Date) so create, update and finalize see `instant` as "now"; timers stay real. */
  async function withClock<T>(
    instant: Date,
    run: () => Promise<T>,
  ): Promise<T> {
    jest.useFakeTimers({
      now: instant,
      doNotFake: [
        'nextTick',
        'setImmediate',
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'hrtime',
        'performance',
      ],
    });
    try {
      return await run();
    } finally {
      jest.useRealTimers();
    }
  }

  /** Stable invoice date so credit-note tests can use fixed calendar dates on any CI day. */
  const fixtureInvoiceDate = new Date('2026-09-21T12:00:00.000Z');

  async function finalizeSalesInvoice(
    quantity = 2,
    unitPrice = 50,
    lineCount = 1,
    /** null keeps the day of issuing (AUT-3315). */
    invoiceDate: Date | null = fixtureInvoiceDate,
  ) {
    const orderRes = await request(app.getHttpServer())
      .post('/api/sales-orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customer_id: customerId,
        items: Array.from({ length: lineCount }, () => ({
          catalog_item_id: catalogItemId,
          description: 'Oil Filter',
          quantity,
          unit_price: unitPrice,
          tax_rate: 20,
        })),
      })
      .expect(201);

    const invoiceRes = await request(app.getHttpServer())
      .post(`/api/sales-orders/${orderRes.body.id}/create-invoice`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);

    const finalized = await request(app.getHttpServer())
      .put(`/api/sales/invoices/${invoiceRes.body.id}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    if (invoiceDate) {
      await backdateIssuedInvoice(
        tenantPrisma,
        invoiceRes.body.id,
        invoiceDate.toISOString().slice(0, 10),
      );
    }

    return finalized.body;
  }

  function createDraftCredit(
    invoiceId: string,
    body: Record<string, unknown>,
    bearer = `Bearer ${authToken}`,
  ) {
    return request(app.getHttpServer())
      .post(`/api/invoices/${invoiceId}/credit-notes`)
      .set('Authorization', bearer)
      .send(body);
  }

  function finalizeCredit(
    creditNoteId: string,
    idempotencyKey: string,
    bearer = `Bearer ${authToken}`,
    expectedVersion = 1,
  ) {
    return request(app.getHttpServer())
      .post(`/api/credit-notes/${creditNoteId}/finalize`)
      .set('Authorization', bearer)
      .send({ expectedVersion, idempotencyKey });
  }

  /**
   * A member of the fixture tenant with `role`, an active MAIN-site membership and that site selected.
   * Site membership is part of the credit-note read scope, so a non-admin caller needs it to reach the
   * role check. `tag` keeps one row per role when several tests need the same role.
   * `withSiteMembership: false` yields a member with no site membership and no active site, for the
   * site-scope refusal.
   */
  async function siteMemberBearer(
    role: TenantMemberRole,
    tag: string,
    { withSiteMembership = true }: { withSiteMembership?: boolean } = {},
  ): Promise<string> {
    const firebaseUid = `aut911-${tag}-${tenant.tenantId}`;
    const email = `aut911-${tag}@example.com`;
    const member = await prisma.user.create({
      data: {
        firebaseUid,
        email,
        active_tenant_id: tenant.tenantId,
        memberships: {
          create: { tenant_id: tenant.tenantId, role, is_active: true },
        },
      },
      select: { id: true },
    });
    createdMemberIds.push(member.id);
    if (withSiteMembership) {
      await tenantPrisma.siteMembership.create({
        data: {
          tenant_id: tenant.tenantId,
          user_id: member.id,
          site_id: siteId,
          is_active: true,
        },
      });
    }

    // A DEMO session needs a sign-in grant to reach authorization (403) instead of failing authentication (401).
    if (role === 'DEMO') {
      const accessRequest = await systemPrisma.landingDemoAccessRequest.create({
        data: {
          email,
          name: 'AUT-911 Demo Viewer',
          betrieb: 'E2E',
          consent_recorded_at: new Date(),
        },
        select: { id: true },
      });
      createdDemoAccessRequestIds.push(accessRequest.id);
      await systemPrisma.landingDemoSignInGrant.create({
        data: {
          access_request_id: accessRequest.id,
          user_id: member.id,
          expires_at: new Date(Date.now() + 60 * 60 * 1000),
        },
      });
    }

    const bearer = `Bearer ${createTestAuthToken(authService, {
      ...tenant,
      firebaseUid,
      email,
      role,
    })}`;
    if (withSiteMembership) {
      await request(app.getHttpServer())
        .patch('/api/me/active-site')
        .set('Authorization', bearer)
        .send({ siteId })
        .expect(200);
    }

    return bearer;
  }

  afterEach(async () => {
    await seedTenantLockDate(tenantPrisma, tenant.tenantId, null);
  });

  async function patchInvoiceSnapshotForLowCentLine(invoiceId: string) {
    const invoice = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
      include: { items: true },
    });
    const snapshot = invoice.snapshot as Record<string, unknown>;
    const item = (snapshot.items as Array<Record<string, unknown>>)[0];

    const patchedSnapshot = {
      ...snapshot,
      items: [
        {
          ...item,
          quantity: '10.000',
          unit_price: '0.01',
          net: '0.05',
          tax: '0.01',
          gross: '0.06',
        },
      ],
      tax_breakdown: [
        {
          rate:
            typeof item.tax_rate === 'string' ||
            typeof item.tax_rate === 'number'
              ? item.tax_rate
              : String(item.tax_rate),
          net: '0.05',
          tax: '0.01',
          gross: '0.06',
        },
      ],
      total_net: '0.05',
      total_tax: '0.01',
      total_gross: '0.06',
    };

    await tenantPrisma.invoice.update({
      where: { id: invoiceId },
      data: {
        total_net: 0.05,
        total_tax: 0.01,
        total_gross: 0.06,
        snapshot: patchedSnapshot,
      },
    });

    return {
      ...invoice,
      items: invoice.items,
      snapshot: patchedSnapshot,
    };
  }

  async function finalizeCreditStatementsFor(lineCount: number) {
    const invoice = await finalizeSalesInvoice(1, 50, lineCount);
    const draft = await createDraftCredit(invoice.id, {
      date: '2026-09-21',
      reason: 'Statement count',
      mode: 'FULL',
    }).expect(201);
    return countDbStatements(async () => {
      await finalizeCredit(draft.body.id, `count-${lineCount}`).expect(201);
    });
  }

  async function listCreditsStatementsFor(rows: number) {
    const invoice = await finalizeSalesInvoice(rows, 50);
    for (let index = 0; index < rows; index += 1) {
      await createDraftCredit(invoice.id, {
        date: '2026-09-21',
        reason: `Row ${index + 1}`,
        mode: 'PARTIAL',
        lines: [{ originalItemId: invoice.items[0].id, quantity: '1.000' }],
      }).expect(201);
    }
    return countDbStatements(async () => {
      await request(app.getHttpServer())
        .get(`/api/credit-notes?originalInvoiceId=${invoice.id}&limit=${rows}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
    });
  }

  it.each([
    ['finalize', finalizeCreditStatementsFor],
    ['list', listCreditsStatementsFor],
  ])(
    'AUT-860 S1: credit note %s sends the same number of SQL statements for 2 and 10 lines or rows',
    async (_flow, statementsFor) => {
      const twoLines = await statementsFor(2);
      const tenLines = await statementsFor(10);

      expect(tenLines).toBe(twoLines);
    },
  );

  it('AUT-4541: refuses a billing error on an ordinary invoice', async () => {
    const invoice = await finalizeSalesInvoice();

    const refused = await createDraftCredit(invoice.id, {
      date: '2026-09-21',
      reason: 'Wrong invoice',
      mode: 'FULL',
      billingError: true,
    }).expect(422);

    expect(refused.body.code).toBe('CREDIT_NOTE_CAUSE_INVALID');
    expect(
      await tenantPrisma.creditNote.count({
        where: { original_invoice_id: invoice.id },
      }),
    ).toBe(0);
  });

  it('AUT-1335: rejects blank reason on create, update and finalize', async () => {
    const invoice = await finalizeSalesInvoice();

    const created = await createDraftCredit(invoice.id, {
      date: '2026-09-21',
      reason: '   ',
      mode: 'FULL',
    }).expect(400);
    expect(created.body.code).toBe('CREDIT_NOTE_REASON_REQUIRED');

    const draft = await createDraftCredit(invoice.id, {
      date: '2026-09-21',
      reason: 'Valid reason',
      mode: 'FULL',
    }).expect(201);

    const updated = await request(app.getHttpServer())
      .patch(`/api/credit-notes/${draft.body.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ expectedVersion: 1, reason: '   ' })
      .expect(400);
    expect(updated.body.code).toBe('CREDIT_NOTE_REASON_REQUIRED');

    await tenantPrisma.creditNote.updateMany({
      where: { id: draft.body.id },
      data: { reason: '' },
    });
    const finalized = await finalizeCredit(
      draft.body.id,
      'cn-blank-reason',
    ).expect(400);
    expect(finalized.body.code).toBe('CREDIT_NOTE_REASON_REQUIRED');

    const stored = await tenantPrisma.creditNote.findFirstOrThrow({
      where: { id: draft.body.id },
    });
    expect(stored.status).toBe('DRAFT');
  });

  it('LI-07: assigns independent CN numbers and replays finalize idempotently', async () => {
    const invoice = await finalizeSalesInvoice();

    const draft = await createDraftCredit(invoice.id, {
      date: '2026-09-21',
      reason: 'Customer return',
      mode: 'FULL',
    }).expect(201);

    const first = await finalizeCredit(draft.body.id, 'cn-finalize-1').expect(
      201,
    );

    expect(first.body.creditNumber).toMatch(/^GS-2026-\d{4}$/);

    const replay = await finalizeCredit(draft.body.id, 'cn-finalize-1').expect(
      201,
    );

    expect(replay.body.creditNumber).toBe(first.body.creditNumber);

    await request(app.getHttpServer())
      .post(`/api/credit-notes/${draft.body.id}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ expectedVersion: 2, idempotencyKey: 'cn-finalize-1' })
      .expect(409);
  });

  it('AUT-1351: finalize starts PDF generation once and a replay does not', async () => {
    const invoice = await finalizeSalesInvoice();
    const draft = await createDraftCredit(invoice.id, {
      date: '2026-09-21',
      reason: 'Customer return',
      mode: 'FULL',
    }).expect(201);
    const generate = jest
      .spyOn(app.get(CreditNotePdfService), 'requestGenerationAfterFinalize')
      .mockResolvedValue(undefined);

    try {
      const first = await finalizeCredit(draft.body.id, 'cn-pdf-1').expect(201);

      expect(generate).toHaveBeenCalledTimes(1);
      expect(generate).toHaveBeenCalledWith(draft.body.id);
      expect(first.body).toHaveProperty('pdfGeneratedAt');
      expect(first.body).toHaveProperty('pdfGenerationError');

      // The mock stores no PDF; without one a replay asks again (AUT-4541).
      await tenantPrisma.creditNote.updateMany({
        where: { id: draft.body.id },
        data: { pdf_storage_key: 'credit-notes/e2e.pdf' },
      });
      await finalizeCredit(draft.body.id, 'cn-pdf-1').expect(201);

      expect(generate).toHaveBeenCalledTimes(1);
    } finally {
      generate.mockRestore();
    }
  });

  it('LI-08: partial credits respect remaining quantity and exact final cents', async () => {
    const invoice = await finalizeSalesInvoice(3, 33.33);

    const firstDraft = await createDraftCredit(invoice.id, {
      date: '2026-09-21',
      reason: 'Partial correction 1',
      mode: 'PARTIAL',
      lines: [{ originalItemId: invoice.items[0].id, quantity: '1.000' }],
    }).expect(201);

    const firstFinal = await finalizeCredit(
      firstDraft.body.id,
      'partial-1',
    ).expect(201);

    const secondDraft = await createDraftCredit(invoice.id, {
      date: '2026-09-21',
      reason: 'Partial correction 2',
      mode: 'PARTIAL',
      lines: [{ originalItemId: invoice.items[0].id, quantity: '2.000' }],
    }).expect(201);

    const secondFinal = await finalizeCredit(
      secondDraft.body.id,
      'partial-2',
    ).expect(201);

    const invoiceSnapshot = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: invoice.id },
    });
    const originalGross = (invoiceSnapshot.snapshot as { total_gross: string })
      .total_gross;
    const creditedGross = (
      Number(firstFinal.body.totalGross) + Number(secondFinal.body.totalGross)
    ).toFixed(2);
    expect(creditedGross).toBe(originalGross);

    await createDraftCredit(invoice.id, {
      date: '2026-09-21',
      reason: 'Too much',
      mode: 'PARTIAL',
      lines: [{ originalItemId: invoice.items[0].id, quantity: '0.001' }],
    }).expect(409);
  });

  it('AUT-1348: amount credit (Kulanz) credits a net amount, keeps the quantity and the rest closes exactly', async () => {
    const invoice = await finalizeSalesInvoice(3, 33.33);
    const lineId = invoice.items[0].id;

    const draft = await createDraftCredit(invoice.id, {
      date: '2026-09-21',
      reason: 'Kulanz',
      mode: 'PARTIAL',
      lines: [{ originalItemId: lineId, netAmount: '10.00' }],
    }).expect(201);
    expect(draft.body.totalNet).toBe('10.00');
    expect(draft.body.items[0].quantity).toBe('0.000');
    expect(draft.body.items[0].snapshot).toMatchObject({
      quantity: '1.000',
      unit_price: '10.00',
      credit_amount_net: '10.00',
    });
    expect(draft.body.items[0].snapshot.description).toMatch(
      /^Preisnachlass: /,
    );

    // Updating the reason alone must keep the amount line.
    const updated = await request(app.getHttpServer())
      .patch(`/api/credit-notes/${draft.body.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ expectedVersion: draft.body.version, reason: 'Kulanz Montage' })
      .expect(200);
    expect(updated.body.totalNet).toBe('10.00');

    const first = await finalizeCredit(
      draft.body.id,
      'amount-1',
      `Bearer ${authToken}`,
      updated.body.version,
    ).expect(201);
    const remaining = first.body.remainingLines.find(
      (line: { originalItemId: string }) => line.originalItemId === lineId,
    );
    expect(remaining.remainingQuantity).toBe('3.000');

    const rest = await createDraftCredit(invoice.id, {
      date: '2026-09-21',
      reason: 'Rest',
      mode: 'PARTIAL',
      lines: [{ originalItemId: lineId, quantity: '3.000' }],
    }).expect(201);
    const restFinal = await finalizeCredit(rest.body.id, 'amount-2').expect(
      201,
    );

    const original = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: invoice.id },
    });
    const originalGross = (original.snapshot as { total_gross: string })
      .total_gross;
    expect(
      (
        Number(first.body.totalGross) + Number(restFinal.body.totalGross)
      ).toFixed(2),
    ).toBe(originalGross);
  });

  it('AUT-1348: amount credit rejects an amount above the remaining net, a missing kind and both kinds', async () => {
    const invoice = await finalizeSalesInvoice(1, 50);
    const lineId = invoice.items[0].id;
    const draftWith = (line: Record<string, string>) =>
      createDraftCredit(invoice.id, {
        date: '2026-09-21',
        reason: 'Kulanz',
        mode: 'PARTIAL',
        lines: [{ originalItemId: lineId, ...line }],
      });

    await draftWith({ netAmount: '50.01' }).expect(409);
    await draftWith({ netAmount: '0.00' }).expect(400);
    await draftWith({ netAmount: '1,5' }).expect(400);
    await draftWith({}).expect(400);
    await draftWith({ netAmount: '5.00', quantity: '1.000' }).expect(400);
  });

  it('LI-08: sequential penny partials never exceed remaining net', async () => {
    const invoice = await finalizeSalesInvoice(10, 0.01);
    const patched = await patchInvoiceSnapshotForLowCentLine(invoice.id);
    const lineId = patched.items[0].id;

    let creditedNet = 0;
    for (let index = 0; index < 5; index += 1) {
      const draft = await createDraftCredit(invoice.id, {
        date: '2026-09-21',
        reason: `Penny partial ${index + 1}`,
        mode: 'PARTIAL',
        lines: [{ originalItemId: lineId, quantity: '1.000' }],
      }).expect(201);

      const finalized = await finalizeCredit(
        draft.body.id,
        `penny-partial-${index}`,
      ).expect(201);

      expect(
        Number(finalized.body.items[0].snapshot.net) +
          Number(finalized.body.items[0].snapshot.tax),
      ).toBeCloseTo(Number(finalized.body.items[0].snapshot.gross), 2);
      creditedNet += Number(finalized.body.items[0].snapshot.net);
    }

    expect(creditedNet).toBeLessThanOrEqual(0.05);
    expect(creditedNet.toFixed(2)).toBe('0.05');

    await createDraftCredit(invoice.id, {
      date: '2026-09-21',
      reason: 'Money depleted',
      mode: 'PARTIAL',
      lines: [{ originalItemId: lineId, quantity: '1.000' }],
    }).expect(409);
  });

  it('LI-08: racing partial finalize rejects the second credit', async () => {
    const invoice = await finalizeSalesInvoice(3, 50);
    const invoiceSnapshot = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: invoice.id },
    });
    const originalGross = Number(
      (invoiceSnapshot.snapshot as { total_gross: string }).total_gross,
    );

    const firstDraft = await createDraftCredit(invoice.id, {
      date: '2026-09-21',
      reason: 'Race partial 1',
      mode: 'PARTIAL',
      lines: [{ originalItemId: invoice.items[0].id, quantity: '2.000' }],
    }).expect(201);

    const secondDraft = await createDraftCredit(invoice.id, {
      date: '2026-09-21',
      reason: 'Race partial 2',
      mode: 'PARTIAL',
      lines: [{ originalItemId: invoice.items[0].id, quantity: '2.000' }],
    }).expect(201);

    const [firstResult, secondResult] = await Promise.all([
      finalizeCredit(firstDraft.body.id, 'race-partial-1'),
      finalizeCredit(secondDraft.body.id, 'race-partial-2'),
    ]);

    const statuses = [firstResult.status, secondResult.status].sort();
    expect(statuses).toEqual([201, 409]);

    const failed = firstResult.status === 409 ? firstResult : secondResult;
    expect(failed.body.code).toBe('CREDIT_LIMIT_EXCEEDED');

    const succeeded = firstResult.status === 201 ? firstResult : secondResult;
    expect(Number(succeeded.body.totalGross)).toBeLessThanOrEqual(
      originalGross,
    );
  });

  it('AUT-2543: rejects a future credit date on create and stores no draft', async () => {
    const invoice = await finalizeSalesInvoice();
    const future = new Date(Date.now() + 400 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);

    const rejected = await createDraftCredit(invoice.id, {
      date: future,
      reason: 'Future date attempt',
      mode: 'FULL',
    }).expect(422);
    expect(rejected.body.code).toBe('CREDIT_DATE_IN_FUTURE');

    expect(
      await tenantPrisma.creditNote.count({
        where: { original_invoice_id: invoice.id },
      }),
    ).toBe(0);
  });

  it('AUT-2543: refuses a credit note on an invoice draft with its own code', async () => {
    const orderRes = await request(app.getHttpServer())
      .post('/api/sales-orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customer_id: customerId,
        items: [
          {
            catalog_item_id: catalogItemId,
            description: 'Oil Filter',
            quantity: 1,
            unit_price: 10,
            tax_rate: 20,
          },
        ],
      })
      .expect(201);
    const invoiceDraft = await request(app.getHttpServer())
      .post(`/api/sales-orders/${orderRes.body.id}/create-invoice`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);

    const res = await createDraftCredit(invoiceDraft.body.id, {
      date: '2026-09-21',
      reason: 'Draft invoice',
      mode: 'FULL',
    }).expect(409);
    expect(res.body.code).toBe('CREDIT_NOTE_REQUIRES_ISSUED_INVOICE');
    expect(res.body.code).not.toMatch(/^HTTP_/);
    expect(res.body.message).not.toMatch(/snapshot/i);
  });

  it('LI-09: rejects credit dates inside locked fiscal period', async () => {
    const invoice = await finalizeSalesInvoice();

    await seedTenantLockDate(
      tenantPrisma,
      tenant.tenantId,
      new Date('2026-09-21T23:59:59.999Z'),
    );

    try {
      const locked = await createDraftCredit(invoice.id, {
        date: '2026-09-21',
        reason: 'Locked period attempt',
        mode: 'FULL',
      }).expect(422);

      expect(locked.body.code).toBe('FISCAL_PERIOD_LOCKED');

      const openPeriodDraft = await createDraftCredit(invoice.id, {
        date: '2026-09-22',
        reason: 'Open period credit',
        mode: 'FULL',
      }).expect(201);

      await finalizeCredit(openPeriodDraft.body.id, 'open-period').expect(201);
    } finally {
      await seedTenantLockDate(tenantPrisma, tenant.tenantId, null);
    }
  });

  it('AUT-1068: rejects creating a credit note on date-only lock_date (UTC midnight) with FISCAL_PERIOD_LOCKED', async () => {
    const invoice = await finalizeSalesInvoice();

    await seedTenantLockDate(
      tenantPrisma,
      tenant.tenantId,
      new Date('2026-09-21T00:00:00.000Z'),
    );

    try {
      const locked = await createDraftCredit(invoice.id, {
        date: '2026-09-21',
        reason: 'On date-only lock_date',
        mode: 'FULL',
      }).expect(422);

      expect(locked.body.code).toBe('FISCAL_PERIOD_LOCKED');
    } finally {
      await seedTenantLockDate(tenantPrisma, tenant.tenantId, null);
    }
  });

  it('LI-10/LI-11: rejects ineligible originals and leaves inventory unchanged', async () => {
    const finalized = await finalizeSalesInvoice();
    const stockBefore = await tenantPrisma.inventoryStock.findMany({
      where: { site_id: siteId },
    });
    const invoiceBefore = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: finalized.id },
    });

    const draft = await createDraftCredit(finalized.id, {
      date: '2026-09-22',
      reason: 'Draft void test',
      mode: 'FULL',
    }).expect(201);

    await request(app.getHttpServer())
      .post(`/api/credit-notes/${draft.body.id}/void`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ expectedVersion: 1 })
      .expect(201);

    const voided = await tenantPrisma.creditNote.findFirstOrThrow({
      where: { id: draft.body.id },
    });
    expect(voided.status).toBe('VOID');
    expect(voided.credit_number).toBeNull();

    const stockAfter = await tenantPrisma.inventoryStock.findMany({
      where: { site_id: siteId },
    });
    const invoiceAfter = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: finalized.id },
    });

    expect(stockAfter).toEqual(stockBefore);
    expect(invoiceAfter.snapshot).toEqual(invoiceBefore.snapshot);
    expect(invoiceAfter.status).toBe(invoiceBefore.status);

    const draftInvoice = await tenantPrisma.invoice.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: customerId,
        site_id: siteId,
        legal_entity_id: invoiceBefore.legal_entity_id,
        status: 'DRAFT',
        date: new Date('2026-09-21'),
        due_date: new Date('2026-10-05'),
        total_net: 10,
        total_tax: 2,
        total_gross: 12,
        items: {
          create: {
            tenant_id: tenant.tenantId,
            description: 'Draft only',
            quantity: 1,
            unit_price: 10,
            tax_rate: 20,
            line_total: 10,
          },
        },
      },
      include: { items: true },
    });

    await createDraftCredit(draftInvoice.id, {
      date: '2026-09-22',
      reason: 'Should fail',
      mode: 'FULL',
    })
      .expect(409)
      .expect((res) => {
        expect(res.body.code).toBe('CREDIT_NOTE_REQUIRES_ISSUED_INVOICE');
      });
  });

  it('LI-10: allows credits against PAID originals', async () => {
    const invoice = await finalizeSalesInvoice();

    await tenantPrisma.invoice.updateMany({
      where: { id: invoice.id },
      data: { status: 'PAID' },
    });

    const draft = await createDraftCredit(invoice.id, {
      date: '2026-09-22',
      reason: 'Paid invoice correction',
      mode: 'FULL',
    }).expect(201);

    await finalizeCredit(draft.body.id, 'paid-original').expect(201);
  });

  it('LI-10: rejects legacy v1 snapshots and foreign lines', async () => {
    const invoice = await finalizeSalesInvoice();
    const invoiceRecord = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: invoice.id },
    });

    const legacyInvoice = await tenantPrisma.invoice.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: customerId,
        site_id: siteId,
        legal_entity_id: invoiceRecord.legal_entity_id,
        status: 'FINALIZED',
        invoice_number: 'LEG-001',
        date: new Date('2026-09-21'),
        due_date: new Date('2026-10-05'),
        total_net: 10,
        total_tax: 2,
        total_gross: 12,
        snapshot: { schema_version: 1, total_gross: '12.00' },
        items: {
          create: {
            tenant_id: tenant.tenantId,
            description: 'Legacy line',
            quantity: 1,
            unit_price: 10,
            tax_rate: 20,
            line_total: 10,
          },
        },
      },
      include: { items: true },
    });

    const legacyResponse = await createDraftCredit(legacyInvoice.id, {
      date: '2026-09-22',
      reason: 'Legacy unsupported',
      mode: 'FULL',
    }).expect(422);

    expect(legacyResponse.body.code).toBe('LEGACY_DOCUMENT_UNSUPPORTED');

    const foreignLine = await createDraftCredit(invoice.id, {
      date: '2026-09-22',
      reason: 'Foreign line',
      mode: 'PARTIAL',
      lines: [{ originalItemId: randomUUID(), quantity: '1.000' }],
    }).expect(400);

    expect(foreignLine.body.message).toContain(
      'Credit line does not belong to the original invoice.',
    );

    const negativeQty = await createDraftCredit(invoice.id, {
      date: '2026-09-22',
      reason: 'Negative qty',
      mode: 'PARTIAL',
      lines: [{ originalItemId: invoice.items[0].id, quantity: '-1.000' }],
    }).expect(400);

    expect(negativeQty.body.code).toBe('CREDIT_QUANTITY_NOT_POSITIVE');
    expect(negativeQty.body.message).toContain(
      'Credit quantity must be greater than zero.',
    );

    const zeroQty = await createDraftCredit(invoice.id, {
      date: '2026-09-22',
      reason: 'Zero qty',
      mode: 'PARTIAL',
      lines: [{ originalItemId: invoice.items[0].id, quantity: '0.000' }],
    }).expect(400);

    expect(zeroQty.body.code).toBe('CREDIT_QUANTITY_NOT_POSITIVE');
    expect(zeroQty.body.message).toContain(
      'Credit quantity must be greater than zero.',
    );
  });

  it('AUT-1334: malformed credit quantities answer 400 CREDIT_QUANTITY_INVALID on create and patch', async () => {
    const invoice = await finalizeSalesInvoice();
    const itemId = invoice.items[0].id;
    const draft = await createDraftCredit(invoice.id, {
      date: '2026-09-22',
      reason: 'Quantity patch target',
      mode: 'FULL',
    }).expect(201);

    for (const quantity of ['abc', '0,5', '1e3', '']) {
      const created = await createDraftCredit(invoice.id, {
        date: '2026-09-22',
        reason: 'Invalid qty',
        mode: 'PARTIAL',
        lines: [{ originalItemId: itemId, quantity }],
      }).expect(400);
      expect(created.body.code).toBe('CREDIT_QUANTITY_INVALID');

      const patched = await request(app.getHttpServer())
        .patch(`/api/credit-notes/${draft.body.id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          expectedVersion: 1,
          lines: [{ originalItemId: itemId, quantity }],
        })
        .expect(400);
      expect(patched.body.code).toBe('CREDIT_QUANTITY_INVALID');
    }
  });

  it('AUT-911: a SALES member with site membership reads the credit-note list', async () => {
    const invoice = await finalizeSalesInvoice();
    const draft = await createDraftCredit(invoice.id, {
      date: '2026-09-22',
      reason: 'SALES reads the list',
      mode: 'FULL',
    }).expect(201);

    const salesBearer = await siteMemberBearer('SALES', 'list');
    const listRes = await request(app.getHttpServer())
      .get('/api/credit-notes')
      .set('Authorization', salesBearer)
      .expect(200);

    const listedIds: string[] = listRes.body.data.map(
      (row: { id: string }) => row.id,
    );
    expect(listedIds).toContain(draft.body.id);
    expect(listRes.body.meta).toEqual(
      expect.objectContaining({ page: 1, pageSize: 50 }),
    );

    const detailRes = await request(app.getHttpServer())
      .get(`/api/credit-notes/${draft.body.id}`)
      .set('Authorization', salesBearer)
      .expect(200);
    expect(detailRes.body.id).toBe(draft.body.id);

    const invoiceContextRes = await request(app.getHttpServer())
      .get(`/api/invoices/${invoice.id}/credit-notes`)
      .set('Authorization', salesBearer)
      .expect(200);
    expect(
      invoiceContextRes.body.creditNotes.map((row: { id: string }) => row.id),
    ).toContain(draft.body.id);
  });

  it.each(['TECH', 'DEMO'] as const)(
    'AUT-911: a %s member is refused credit-note list, detail and PDF reads with 403',
    async (role) => {
      const invoice = await finalizeSalesInvoice();
      const draft = await createDraftCredit(invoice.id, {
        date: '2026-09-22',
        reason: `${role} reads are refused`,
        mode: 'FULL',
      }).expect(201);

      const bearer = await siteMemberBearer(role, role.toLowerCase());

      await request(app.getHttpServer())
        .get('/api/credit-notes')
        .set('Authorization', bearer)
        .expect(403);
      await request(app.getHttpServer())
        .get(`/api/credit-notes/${draft.body.id}`)
        .set('Authorization', bearer)
        .expect(403);
      await request(app.getHttpServer())
        .get(`/api/credit-notes/${draft.body.id}/pdf`)
        .set('Authorization', bearer)
        .expect(403);
    },
  );

  it('AUT-911: a SALES member reads a credit note PDF with 200', async () => {
    const invoice = await finalizeSalesInvoice();
    const draft = await createDraftCredit(invoice.id, {
      date: '2026-09-22',
      reason: 'SALES reads the PDF',
      mode: 'FULL',
    }).expect(201);
    await finalizeCredit(draft.body.id, 'aut911-sales-pdf').expect(201);

    const pdfBytes = Buffer.from('%PDF-1.4 credit note read fixture\n%%EOF');
    const expectedKey = `credit-notes/${draft.body.id}.pdf`;
    const openPdf = jest
      .spyOn(app.get(PdfStorage), 'getPdfStream')
      .mockImplementation(async () => ({
        bucket: 'e2e-credit-note-pdf',
        key: expectedKey,
        stream: Readable.from(pdfBytes),
        contentType: 'application/pdf',
        contentLength: pdfBytes.byteLength,
      }));

    const salesBearer = await siteMemberBearer('SALES', 'pdf');
    try {
      const pdfRes = await request(app.getHttpServer())
        .get(`/api/credit-notes/${draft.body.id}/pdf`)
        .set('Authorization', salesBearer)
        .expect(200);

      expect(pdfRes.headers['content-type']).toContain('application/pdf');
      expect(openPdf).toHaveBeenCalledWith(
        expect.objectContaining({ key: expectedKey }),
      );
    } finally {
      openPdf.mockRestore();
    }
  });

  it('AUT-911: a SALES member without site membership is refused the credit note PDF with 403', async () => {
    const invoice = await finalizeSalesInvoice();
    const draft = await createDraftCredit(invoice.id, {
      date: '2026-09-22',
      reason: 'SALES without site reads the PDF',
      mode: 'FULL',
    }).expect(201);
    await finalizeCredit(draft.body.id, 'aut911-sales-pdf-no-site').expect(201);

    const pdfBytes = Buffer.from('%PDF-1.4 credit note read fixture\n%%EOF');
    const openPdf = jest
      .spyOn(app.get(PdfStorage), 'getPdfStream')
      .mockImplementation(async () => ({
        bucket: 'e2e-credit-note-pdf',
        key: `credit-notes/${draft.body.id}.pdf`,
        stream: Readable.from(pdfBytes),
        contentType: 'application/pdf',
        contentLength: pdfBytes.byteLength,
      }));

    const outsiderBearer = await siteMemberBearer('SALES', 'pdf-no-site', {
      withSiteMembership: false,
    });
    try {
      const pdfRes = await request(app.getHttpServer())
        .get(`/api/credit-notes/${draft.body.id}/pdf`)
        .set('Authorization', outsiderBearer)
        .expect(403);

      expect(pdfRes.body.message).toContain('active site membership');
      expect(openPdf).not.toHaveBeenCalled();
    } finally {
      openPdf.mockRestore();
    }
  });

  it.each(['create from invoice', 'finalize'] as const)(
    'AUT-911: a SALES member is refused %s with 403',
    async (operation) => {
      const invoice = await finalizeSalesInvoice();
      const draft = await createDraftCredit(invoice.id, {
        date: '2026-09-22',
        reason: 'Admin draft, SALES may not change it',
        mode: 'FULL',
      }).expect(201);
      const salesBearer = await siteMemberBearer(
        'SALES',
        `write-${operation.split(' ').join('-')}`,
      );

      const attempts: Record<typeof operation, { path: string; body: object }> =
        {
          finalize: {
            path: `/api/credit-notes/${draft.body.id}/finalize`,
            body: { expectedVersion: 1, idempotencyKey: randomUUID() },
          },
          'create from invoice': {
            path: `/api/invoices/${invoice.id}/credit-notes`,
            body: { date: '2026-09-23', reason: 'SALES attempt', mode: 'FULL' },
          },
        };
      const attempt = attempts[operation];

      await request(app.getHttpServer())
        .post(attempt.path)
        .set('Authorization', salesBearer)
        .send(attempt.body)
        .expect(403);

      const untouched = await tenantPrisma.creditNote.findMany({
        where: { original_invoice_id: invoice.id },
        select: { id: true, status: true },
      });
      expect(untouched).toEqual([{ id: draft.body.id, status: 'DRAFT' }]);
    },
  );

  it('AUT-911: a SALES member is refused generate pdf with 403', async () => {
    const invoice = await finalizeSalesInvoice();
    const draft = await createDraftCredit(invoice.id, {
      date: '2026-09-22',
      reason: 'Finalized, SALES may not regenerate the PDF',
      mode: 'FULL',
    }).expect(201);
    await finalizeCredit(draft.body.id, 'aut911-sales-generate').expect(201);

    // The note is FINALIZED and on the SALES member's site, so the status gate that
    // answers 400 for drafts and the site check would both pass for OWNER/ADMIN. Only
    // the OWNER/ADMIN role gate on PDF generation can refuse this caller, with 403.
    const salesBearer = await siteMemberBearer('SALES', 'write-generate-pdf');
    await request(app.getHttpServer())
      .post(`/api/credit-notes/${draft.body.id}/pdf`)
      .set('Authorization', salesBearer)
      .send({})
      .expect(403);

    const unchanged = await tenantPrisma.creditNote.findFirstOrThrow({
      where: { id: draft.body.id },
      select: { status: true, pdf_generated_at: true },
    });
    expect(unchanged.status).toBe('FINALIZED');
    expect(unchanged.pdf_generated_at).toBeNull();
  });

  it('AUT-1352: an ACCOUNTING member creates, edits, finalizes, prints and voids credit notes', async () => {
    const invoice = await finalizeSalesInvoice();
    const bearer = await siteMemberBearer('ACCOUNTING', 'write-happy');
    const auth = (req: request.Test) => req.set('Authorization', bearer);
    const spyAutoPdf = jest
      .spyOn(app.get(CreditNotePdfService), 'requestGenerationAfterFinalize')
      .mockResolvedValue(undefined);
    const generated = {
      creditNoteId: 'pending',
      bucket: 'e2e-credit-note-pdf',
      key: 'credit-notes/e2e.pdf',
      generatedAt: new Date(),
    };
    const spyGenerate = jest
      .spyOn(app.get(CreditNotePdfService), 'generateNow')
      .mockResolvedValue(generated);
    try {
      const draft = await createDraftCredit(
        invoice.id,
        { date: '2026-09-22', reason: 'ACCOUNTING creates', mode: 'FULL' },
        bearer,
      ).expect(201);

      const edited = await auth(
        request(app.getHttpServer()).patch(
          `/api/credit-notes/${draft.body.id}`,
        ),
      )
        .send({ expectedVersion: 1, reason: 'ACCOUNTING edits the reason' })
        .expect(200);
      expect(edited.body.reason).toBe('ACCOUNTING edits the reason');

      const finalized = await auth(
        request(app.getHttpServer()).post(
          `/api/credit-notes/${draft.body.id}/finalize`,
        ),
      )
        .send({
          expectedVersion: edited.body.version,
          idempotencyKey: 'aut1352-accounting-finalize',
        })
        .expect(201);
      expect(finalized.body.status).toBe('FINALIZED');

      await auth(
        request(app.getHttpServer()).post(
          `/api/credit-notes/${draft.body.id}/pdf`,
        ),
      )
        .send({})
        .expect(201);
      expect(spyGenerate).toHaveBeenCalledTimes(1);

      const second = await finalizeSalesInvoice();
      const voidDraft = await createDraftCredit(
        second.id,
        { date: '2026-09-22', reason: 'ACCOUNTING voids', mode: 'FULL' },
        bearer,
      ).expect(201);
      await auth(
        request(app.getHttpServer()).post(
          `/api/credit-notes/${voidDraft.body.id}/void`,
        ),
      )
        .send({ expectedVersion: 1 })
        .expect(201);
      const voided = await tenantPrisma.creditNote.findFirstOrThrow({
        where: { id: voidDraft.body.id },
        select: { status: true },
      });
      expect(voided.status).toBe('VOID');
    } finally {
      spyAutoPdf.mockRestore();
      spyGenerate.mockRestore();
    }
  });

  it.each(['create from invoice', 'finalize'] as const)(
    'AUT-1352: an ACCOUNTING member without site membership is refused %s with 403',
    async (operation) => {
      const invoice = await finalizeSalesInvoice();
      const draft = await createDraftCredit(invoice.id, {
        date: '2026-09-22',
        reason: 'Admin draft, ACCOUNTING has no site',
        mode: 'FULL',
      }).expect(201);
      const outsider = await siteMemberBearer(
        'ACCOUNTING',
        `no-site-${operation.split(' ').join('-')}`,
        { withSiteMembership: false },
      );

      const attempt =
        operation === 'finalize'
          ? {
              path: `/api/credit-notes/${draft.body.id}/finalize`,
              body: { expectedVersion: 1, idempotencyKey: randomUUID() },
            }
          : {
              path: `/api/invoices/${invoice.id}/credit-notes`,
              body: { date: '2026-09-23', reason: 'No site', mode: 'FULL' },
            };
      await request(app.getHttpServer())
        .post(attempt.path)
        .set('Authorization', outsider)
        .send(attempt.body)
        .expect(403);

      const untouched = await tenantPrisma.creditNote.findMany({
        where: { original_invoice_id: invoice.id },
        select: { id: true, status: true },
      });
      expect(untouched).toEqual([{ id: draft.body.id, status: 'DRAFT' }]);
    },
  );

  /** RE with "Lichtmaschine" 300.00 and "Altteilpfand Rückgabe" -50.00 (20 % VAT): 250.00 net / 300.00 gross. */
  async function finalizeInvoiceWithDepositLine() {
    const invoice = await finalizeSalesInvoice(1, 300, 2);
    const stored = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: invoice.id },
    });
    const snapshot = stored.snapshot as Prisma.InputJsonObject;
    const items = snapshot.items as Prisma.InputJsonObject[];
    const buckets = snapshot.tax_breakdown as Prisma.InputJsonObject[];
    await tenantPrisma.invoice.update({
      where: { id: invoice.id },
      data: {
        total_net: '250.00',
        total_tax: '50.00',
        total_gross: '300.00',
        snapshot: {
          ...snapshot,
          items: [
            items[0],
            {
              ...items[1],
              description: 'Altteilpfand Rückgabe',
              unit_price: '-50.00',
              net: '-50.00',
              tax: '-10.00',
              gross: '-60.00',
            },
          ],
          tax_breakdown: buckets.map((bucket) => ({
            ...bucket,
            net: '250.00',
            tax: '50.00',
            gross: '300.00',
          })),
          total_net: '250.00',
          total_tax: '50.00',
          total_gross: '300.00',
        },
      },
    });
    return invoice as { id: string; items: { id: string }[] };
  }

  describe('AUT-2943: invoices with a negative line (deposit return, discount line)', () => {
    it('full credit reverses both lines to 250.00 net / 300.00 gross, finalizes, and a second credit is refused', async () => {
      const invoice = await finalizeInvoiceWithDepositLine();

      const draft = await createDraftCredit(invoice.id, {
        date: '2026-09-22',
        reason: 'Lichtmaschine zurück',
        mode: 'FULL',
      }).expect(201);
      expect(draft.body.totalNet).toBe('250.00');
      expect(draft.body.totalTax).toBe('50.00');
      expect(draft.body.totalGross).toBe('300.00');

      const finalized = await finalizeCredit(
        draft.body.id,
        'aut-2943-full',
      ).expect(201);
      expect(finalized.body.totalGross).toBe('300.00');
      const negativeLine = finalized.body.items.find(
        (item: { originalInvoiceItemId: string }) =>
          item.originalInvoiceItemId === invoice.items[1].id,
      );
      expect(negativeLine.snapshot).toMatchObject({
        net: '-50.00',
        gross: '-60.00',
      });
      const stored = await tenantPrisma.creditNote.findFirstOrThrow({
        where: { id: draft.body.id },
      });
      expect(
        (
          stored.snapshot as {
            total_gross: string;
            tax_breakdown: { net: string }[];
          }
        ).total_gross,
      ).toBe('300.00');

      const again = await createDraftCredit(invoice.id, {
        date: '2026-09-22',
        reason: 'Doppelt',
        mode: 'PARTIAL',
        lines: [{ originalItemId: invoice.items[0].id, quantity: '1.000' }],
      }).expect(409);
      expect(again.body.code).toBe('CREDIT_LIMIT_EXCEEDED');
    });

    it('partial credit needs the negative line for the full positive quantity; both together stay within the invoice', async () => {
      const invoice = await finalizeInvoiceWithDepositLine();
      const before = await tenantPrisma.creditNote.count();

      const tooMuch = await createDraftCredit(invoice.id, {
        date: '2026-09-22',
        reason: 'Nur positive Zeile',
        mode: 'PARTIAL',
        lines: [{ originalItemId: invoice.items[0].id, quantity: '1.000' }],
      }).expect(409);
      expect(tooMuch.body.code).toBe('CREDIT_LIMIT_EXCEEDED');
      expect(await tenantPrisma.creditNote.count()).toBe(before);

      const both = await createDraftCredit(invoice.id, {
        date: '2026-09-22',
        reason: 'Beide Zeilen',
        mode: 'PARTIAL',
        lines: [
          { originalItemId: invoice.items[0].id, quantity: '1.000' },
          { originalItemId: invoice.items[1].id, quantity: '1.000' },
        ],
      }).expect(201);
      expect(both.body.totalGross).toBe('300.00');
    });

    it('refuses a credit that holds only the negative line, and a price reduction on it', async () => {
      const invoice = await finalizeInvoiceWithDepositLine();
      const before = await tenantPrisma.creditNote.count();

      const only = await createDraftCredit(invoice.id, {
        date: '2026-09-22',
        reason: 'Nur Pfand',
        mode: 'PARTIAL',
        lines: [{ originalItemId: invoice.items[1].id, quantity: '1.000' }],
      }).expect(422);
      expect(only.body.code).toBe('NEGATIVE_LINE_CREDIT_UNSUPPORTED');

      const amount = await createDraftCredit(invoice.id, {
        date: '2026-09-22',
        reason: 'Nachlass auf Pfand',
        mode: 'PARTIAL',
        lines: [{ originalItemId: invoice.items[1].id, netAmount: '10.00' }],
      }).expect(422);
      expect(amount.body.code).toBe('NEGATIVE_LINE_CREDIT_UNSUPPORTED');
      expect(await tenantPrisma.creditNote.count()).toBe(before);
    });

    it('a price reduction on the positive line plus the rest never exceeds 300.00 gross in total', async () => {
      const invoice = await finalizeInvoiceWithDepositLine();

      const reduction = await createDraftCredit(invoice.id, {
        date: '2026-09-22',
        reason: 'Preisnachlass',
        mode: 'PARTIAL',
        lines: [{ originalItemId: invoice.items[0].id, netAmount: '100.00' }],
      }).expect(201);
      expect(reduction.body.totalGross).toBe('120.00');
      const first = await finalizeCredit(
        reduction.body.id,
        'aut-2943-red',
      ).expect(201);

      const rest = await createDraftCredit(invoice.id, {
        date: '2026-09-22',
        reason: 'Rest',
        mode: 'FULL',
      }).expect(201);
      const closed = await finalizeCredit(rest.body.id, 'aut-2943-rest').expect(
        201,
      );
      expect(
        (
          Number(first.body.totalGross) + Number(closed.body.totalGross)
        ).toFixed(2),
      ).toBe('300.00');

      await createDraftCredit(invoice.id, {
        date: '2026-09-22',
        reason: 'Zu viel',
        mode: 'FULL',
      }).expect(409);
    });

    it('a price reduction of 250.00 net leaves a zero-sum remainder that reads as FULLY_CREDITED', async () => {
      const invoice = await finalizeInvoiceWithDepositLine();
      const reduction = await createDraftCredit(invoice.id, {
        date: '2026-09-22',
        reason: 'Preisnachlass',
        mode: 'PARTIAL',
        lines: [{ originalItemId: invoice.items[0].id, netAmount: '250.00' }],
      }).expect(201);
      await finalizeCredit(reduction.body.id, 'aut-2943-zero').expect(201);

      const context = await request(app.getHttpServer())
        .get(`/api/invoices/${invoice.id}/credit-notes`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(context.body.coverageStatus).toBe('FULLY_CREDITED');

      const full = await createDraftCredit(invoice.id, {
        date: '2026-09-22',
        reason: 'Rest',
        mode: 'FULL',
      }).expect(422);
      expect(full.body.code).toBe('NEGATIVE_LINE_CREDIT_UNSUPPORTED');
    });

    it('refuses a positive-only credit when the negative line has another VAT rate', async () => {
      const invoice = await finalizeInvoiceWithDepositLine();
      const stored = await tenantPrisma.invoice.findFirstOrThrow({
        where: { id: invoice.id },
      });
      const snapshot = stored.snapshot as Prisma.InputJsonObject;
      const items = snapshot.items as Prisma.InputJsonObject[];
      const bucket = (snapshot.tax_breakdown as Prisma.InputJsonObject[])[0];
      await tenantPrisma.invoice.update({
        where: { id: invoice.id },
        data: {
          total_tax: '55.00',
          total_gross: '305.00',
          snapshot: {
            ...snapshot,
            items: [
              items[0],
              { ...items[1], tax_rate: '10.00', tax: '-5.00', gross: '-55.00' },
            ],
            tax_breakdown: [
              {
                ...bucket,
                rate: '10.00',
                net: '-50.00',
                tax: '-5.00',
                gross: '-55.00',
              },
              {
                ...bucket,
                rate: '20.00',
                net: '300.00',
                tax: '60.00',
                gross: '360.00',
              },
            ],
            total_tax: '55.00',
            total_gross: '305.00',
          },
        },
      });
      const before = await tenantPrisma.creditNote.count();

      const response = await createDraftCredit(invoice.id, {
        date: '2026-09-22',
        reason: 'Nur Teil',
        mode: 'PARTIAL',
        lines: [{ originalItemId: invoice.items[0].id, quantity: '1.000' }],
      }).expect(409);
      expect(response.body.code).toBe('CREDIT_LIMIT_EXCEEDED');
      expect(await tenantPrisma.creditNote.count()).toBe(before);
    });

    it('finalize of a draft re-checks the cap against credits finalized meanwhile', async () => {
      const invoice = await finalizeInvoiceWithDepositLine();
      const draft = await createDraftCredit(invoice.id, {
        date: '2026-09-22',
        reason: 'Entwurf',
        mode: 'FULL',
      }).expect(201);
      const other = await createDraftCredit(invoice.id, {
        date: '2026-09-22',
        reason: 'Anderer Entwurf',
        mode: 'FULL',
      }).expect(201);
      await finalizeCredit(other.body.id, 'aut-2943-other').expect(201);

      const blocked = await finalizeCredit(
        draft.body.id,
        'aut-2943-late',
      ).expect(409);
      expect(blocked.body.code).toBe('CREDIT_LIMIT_EXCEEDED');
      const stored = await tenantPrisma.creditNote.findFirstOrThrow({
        where: { id: draft.body.id },
      });
      expect(stored.status).toBe('DRAFT');
    });
  });

  it('LI-11: rejects margin partial updates and finalized mutations', async () => {
    const invoice = await finalizeSalesInvoice();
    const invoiceRecord = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: invoice.id },
    });
    const snapshot = invoiceRecord.snapshot as Record<string, unknown>;

    await tenantPrisma.invoice.update({
      where: { id: invoice.id },
      data: {
        snapshot: {
          ...snapshot,
          tax_mode: 'MARGIN_SCHEME',
          margin: {
            cost_basis: '80.00',
            margin_tax: '4.00',
            tax_rate: '20.00',
            calculation_profile: 'vehicle-margin-v1',
          },
        },
      },
    });

    const draft = await createDraftCredit(invoice.id, {
      date: '2026-09-22',
      reason: 'Margin full draft',
      mode: 'FULL',
    }).expect(201);

    const partialPatch = await request(app.getHttpServer())
      .patch(`/api/credit-notes/${draft.body.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expectedVersion: 1,
        lines: [
          {
            originalItemId: invoice.items[0].id,
            quantity: '1.000',
          },
        ],
      })
      .expect(422);

    expect(partialPatch.body.code).toBe('UNSUPPORTED_TAX_PROFILE');

    const finalizedDraft = await createDraftCredit(invoice.id, {
      date: '2026-09-22',
      reason: 'Finalize mutation guard',
      mode: 'FULL',
    }).expect(201);

    await finalizeCredit(finalizedDraft.body.id, 'finalized-mutation').expect(
      201,
    );

    await request(app.getHttpServer())
      .patch(`/api/credit-notes/${finalizedDraft.body.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ expectedVersion: 2, reason: 'Too late' })
      .expect(409);

    await request(app.getHttpServer())
      .post(`/api/credit-notes/${finalizedDraft.body.id}/void`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ expectedVersion: 2 })
      .expect(409);
  });

  describe('AUT-1373: PATCH /credit-notes/:id (updateDraft)', () => {
    function patchCredit(id: string, body: Record<string, unknown>) {
      return request(app.getHttpServer())
        .patch(`/api/credit-notes/${id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send(body);
    }

    it('AUT-2543: a date-only PATCH of a FULL draft works after a partial credit used up the balance', async () => {
      const invoice = await finalizeSalesInvoice(2, 50, 1);
      const full = await createDraftCredit(invoice.id, {
        date: '2026-09-21',
        reason: 'Full draft',
        mode: 'FULL',
      }).expect(201);
      const partial = await createDraftCredit(invoice.id, {
        date: '2026-09-21',
        reason: 'Partial first',
        mode: 'PARTIAL',
        lines: [{ originalItemId: invoice.items[0].id, quantity: '1.000' }],
      }).expect(201);
      await finalizeCredit(partial.body.id, 'aut-2543-partial').expect(201);

      const patched = await patchCredit(full.body.id, {
        expectedVersion: full.body.version,
        date: '2026-09-22',
      }).expect(200);
      expect(patched.body.version).toBe(full.body.version + 1);
      expect(patched.body.date.slice(0, 10)).toBe('2026-09-22');
    });

    it('AUT-2543: rejects a future date on PATCH and leaves the draft unchanged', async () => {
      const invoice = await finalizeSalesInvoice(2, 50, 1);
      const draft = await createDraftCredit(invoice.id, {
        date: '2026-09-21',
        reason: 'Draft',
        mode: 'FULL',
      }).expect(201);
      const before = await storedDraft(draft.body.id);
      const future = new Date(Date.now() + 400 * 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10);

      const res = await patchCredit(draft.body.id, {
        expectedVersion: draft.body.version,
        date: future,
      }).expect(422);
      expect(res.body.code).toBe('CREDIT_DATE_IN_FUTURE');
      expect(await storedDraft(draft.body.id)).toEqual(before);
    });

    async function createPartialDraftOnFirstLine() {
      const invoice = await finalizeSalesInvoice(2, 50, 2);
      const draft = await createDraftCredit(invoice.id, {
        date: '2026-09-21',
        reason: 'Initial reason',
        mode: 'PARTIAL',
        lines: [{ originalItemId: invoice.items[0].id, quantity: '1.000' }],
      }).expect(201);
      return { invoice, draft: draft.body };
    }

    async function storedDraft(id: string) {
      const row = await tenantPrisma.creditNote.findFirstOrThrow({
        where: { id },
        include: { items: true },
      });
      return {
        version: row.version,
        reason: row.reason,
        date: row.date.toISOString(),
        totalNet: row.total_net.toFixed(2),
        totalTax: row.total_tax.toFixed(2),
        totalGross: row.total_gross.toFixed(2),
        items: row.items
          .map(
            (item) =>
              `${item.original_invoice_item_id}:${item.quantity.toFixed(3)}`,
          )
          .sort(),
      };
    }

    it('replaces lines, recomputes totals, bumps version and applies reason and date', async () => {
      const { invoice, draft } = await createPartialDraftOnFirstLine();
      expect(draft.version).toBe(1);
      expect(draft.totalNet).toBe('50.00');

      const patched = await patchCredit(draft.id, {
        expectedVersion: 1,
        reason: 'Changed reason',
        date: '2026-09-22',
        lines: [{ originalItemId: invoice.items[1].id, quantity: '2.000' }],
      }).expect(200);

      expect(patched.body.version).toBe(2);
      expect(patched.body.reason).toBe('Changed reason');
      expect(patched.body.date).toBe('2026-09-22');
      expect(patched.body.items).toHaveLength(1);
      expect(patched.body.items[0].originalInvoiceItemId).toBe(
        invoice.items[1].id,
      );
      expect(patched.body.items[0].quantity).toBe('2.000');
      expect(patched.body.totalNet).toBe('100.00');
      expect(patched.body.totalTax).toBe('20.00');
      expect(patched.body.totalGross).toBe('120.00');

      const rows = await tenantPrisma.creditNoteItem.findMany({
        where: { credit_note_id: draft.id },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].original_invoice_item_id).toBe(invoice.items[1].id);
    });

    it('keeps lines and totals when only header fields are sent and still bumps version', async () => {
      const { draft } = await createPartialDraftOnFirstLine();
      const before = await storedDraft(draft.id);

      const patched = await patchCredit(draft.id, {
        expectedVersion: 1,
        reason: 'Header only',
      }).expect(200);

      expect(patched.body.version).toBe(2);
      expect(patched.body.reason).toBe('Header only');
      expect(patched.body.items).toHaveLength(1);
      expect(patched.body.totalNet).toBe(draft.totalNet);
      expect(patched.body.totalTax).toBe(draft.totalTax);
      expect(patched.body.totalGross).toBe(draft.totalGross);

      const after = await storedDraft(draft.id);
      expect(after.items).toEqual(before.items);
      expect(after.totalNet).toBe(before.totalNet);
      expect(after.totalGross).toBe(before.totalGross);
      expect(after.version).toBe(before.version + 1);
    });

    it('rejects a stale expectedVersion with 409 and leaves the draft unchanged', async () => {
      const { invoice, draft } = await createPartialDraftOnFirstLine();
      await patchCredit(draft.id, {
        expectedVersion: 1,
        reason: 'First writer',
      }).expect(200);
      const before = await storedDraft(draft.id);

      await patchCredit(draft.id, {
        expectedVersion: 1,
        reason: 'Lost update',
        lines: [{ originalItemId: invoice.items[1].id, quantity: '2.000' }],
      }).expect(409);

      expect(await storedDraft(draft.id)).toEqual(before);
      expect(before.reason).toBe('First writer');
      expect(before.version).toBe(2);
    });

    it('rejects a quantity above the remaining balance with 409 CREDIT_LIMIT_EXCEEDED and leaves the draft unchanged', async () => {
      const { invoice, draft } = await createPartialDraftOnFirstLine();
      const before = await storedDraft(draft.id);

      const response = await patchCredit(draft.id, {
        expectedVersion: 1,
        lines: [{ originalItemId: invoice.items[0].id, quantity: '2.001' }],
      }).expect(409);

      expect(response.body.code).toBe('CREDIT_LIMIT_EXCEEDED');
      expect(await storedDraft(draft.id)).toEqual(before);
    });

    it('AUT-2951: changes, adds and removes price reduction lines up to the remaining net', async () => {
      const invoice = await finalizeSalesInvoice(1, 100, 2);
      const [first, second] = invoice.items as { id: string }[];
      const draft = await createDraftCredit(invoice.id, {
        date: '2026-09-21',
        reason: 'Kulanz',
        mode: 'PARTIAL',
        lines: [{ originalItemId: first.id, netAmount: '48.00' }],
      }).expect(201);

      const added = await patchCredit(draft.body.id, {
        expectedVersion: 1,
        lines: [
          { originalItemId: first.id, netAmount: '50.00' },
          { originalItemId: second.id, netAmount: '10.00' },
        ],
      }).expect(200);
      expect(added.body.totalNet).toBe('60.00');
      expect(added.body.totalGross).toBe('72.00');
      expect(added.body.items).toHaveLength(2);

      const removed = await patchCredit(draft.body.id, {
        expectedVersion: 2,
        lines: [{ originalItemId: second.id, netAmount: '100.00' }],
      }).expect(200);
      expect(removed.body.totalNet).toBe('100.00');
      expect(removed.body.items).toHaveLength(1);
      const before = await storedDraft(draft.body.id);

      const above = await patchCredit(draft.body.id, {
        expectedVersion: 3,
        lines: [{ originalItemId: second.id, netAmount: '100.01' }],
      }).expect(409);
      expect(above.body.code).toBe('CREDIT_LIMIT_EXCEEDED');

      const stale = await patchCredit(draft.body.id, {
        expectedVersion: 2,
        lines: [{ originalItemId: second.id, netAmount: '1.00' }],
      }).expect(409);
      expect(stale.body.code).toBe('CREDIT_NOTE_STALE');
      expect(await storedDraft(draft.body.id)).toEqual(before);

      const finalized = await finalizeCredit(
        draft.body.id,
        `aut-2951-${draft.body.id}`,
        `Bearer ${authToken}`,
        3,
      ).expect(201);
      expect(finalized.body.totalNet).toBe('100.00');
      expect(finalized.body.totalGross).toBe('120.00');
    });

    it('AUT-2951: a SALES member is refused a line change with 403', async () => {
      const { invoice, draft } = await createPartialDraftOnFirstLine();
      const before = await storedDraft(draft.id);
      const salesBearer = await siteMemberBearer('SALES', 'aut2951-patch');

      await request(app.getHttpServer())
        .patch(`/api/credit-notes/${draft.id}`)
        .set('Authorization', salesBearer)
        .send({
          expectedVersion: 1,
          lines: [{ originalItemId: invoice.items[1].id, netAmount: '1.00' }],
        })
        .expect(403);

      expect(await storedDraft(draft.id)).toEqual(before);
    });

    it('AUT-2951: another tenant cannot change the lines of a draft (404)', async () => {
      const { invoice, draft } = await createPartialDraftOnFirstLine();
      const before = await storedDraft(draft.id);
      const other = await createTestTenant(prisma, 'aut2951-other');

      await request(app.getHttpServer())
        .patch(`/api/credit-notes/${draft.id}`)
        .set(
          'Authorization',
          `Bearer ${createTestAuthToken(authService, other)}`,
        )
        .send({
          expectedVersion: 1,
          lines: [{ originalItemId: invoice.items[1].id, netAmount: '1.00' }],
        })
        .expect(404);

      expect(await storedDraft(draft.id)).toEqual(before);
    });

    it('finalizes after PATCH with the totals of the updated draft', async () => {
      const { invoice, draft } = await createPartialDraftOnFirstLine();
      const patched = await patchCredit(draft.id, {
        expectedVersion: 1,
        date: '2026-09-22',
        lines: [{ originalItemId: invoice.items[1].id, quantity: '2.000' }],
      }).expect(200);

      const finalized = await request(app.getHttpServer())
        .post(`/api/credit-notes/${draft.id}/finalize`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          expectedVersion: patched.body.version,
          idempotencyKey: 'aut-1373-finalize-after-patch',
        })
        .expect(201);

      expect(finalized.body.status).toBe('FINALIZED');
      expect(finalized.body.totalNet).toBe(patched.body.totalNet);
      expect(finalized.body.totalTax).toBe(patched.body.totalTax);
      expect(finalized.body.totalGross).toBe(patched.body.totalGross);
      expect(finalized.body.totalGross).toBe('120.00');
    });
  });

  it('LI-11: finalized credits leave inventory unchanged and preserve unit price', async () => {
    const invoice = await finalizeSalesInvoice();
    const stockBefore = await tenantPrisma.inventoryStock.findMany({
      where: { site_id: siteId },
    });
    const originalSnapshot = (
      await tenantPrisma.invoice.findFirstOrThrow({ where: { id: invoice.id } })
    ).snapshot as { items: Array<{ unit_price: string }> };

    const draft = await createDraftCredit(invoice.id, {
      date: '2026-09-22',
      reason: 'Inventory neutral credit',
      mode: 'FULL',
    }).expect(201);

    const finalized = await finalizeCredit(
      draft.body.id,
      'inventory-neutral',
    ).expect(201);

    const stockAfter = await tenantPrisma.inventoryStock.findMany({
      where: { site_id: siteId },
    });
    expect(stockAfter).toEqual(stockBefore);

    expect(finalized.body.items[0].snapshot.unit_price).toBe(
      originalSnapshot.items[0].unit_price,
    );
    expect(finalized.body.items[0].snapshot.line_discount_type).toBeDefined();
  });

  it('AUT-1068 S1-S3: uses Europe/Vienna calendar for invoice snapshot, CN number year, CN snapshot and CN API at 2027-01-01 00:30 Vienna', async () => {
    const viennaNewYearInstant = new Date('2026-12-31T23:30:00.000Z');
    // Issued at that instant: the invoice day is the Vienna day of issuing.
    const invoice = await withClock(viennaNewYearInstant, () =>
      finalizeSalesInvoice(2, 50, 1, null),
    );

    const storedInvoice = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: invoice.id },
    });
    const invoiceSnapshot = storedInvoice.snapshot as {
      date: string;
      due_date: string;
      supply_date_from: string;
      supply_date_to: string;
    };
    expect(invoiceSnapshot.date).toBe('2027-01-01');
    expect(invoiceSnapshot.due_date).toBe('2027-01-15');
    expect(invoiceSnapshot.supply_date_from).toBe('2027-01-01');
    expect(invoiceSnapshot.supply_date_to).toBe('2027-01-01');
    const storedInvoiceDateSlice = storedInvoice.date
      .toISOString()
      .slice(0, 10);
    expect(storedInvoiceDateSlice).toBe('2027-01-01');
    expect(storedInvoice.supply_date_from?.toISOString().slice(0, 10)).toBe(
      '2027-01-01',
    );
    expect(storedInvoice.supply_date_to?.toISOString().slice(0, 10)).toBe(
      '2027-01-01',
    );

    // A credit date on the UTC previous day (2026-12-31) is before the Vienna invoice day (2027-01-01)
    await createDraftCredit(invoice.id, {
      date: '2026-12-31',
      reason: 'Before Vienna invoice day',
      mode: 'FULL',
    })
      .expect(400)
      .expect((res) => {
        expect(res.body.code).toBe('CREDIT_DATE_BEFORE_INVOICE');
      });

    const draft = await withClock(viennaNewYearInstant, () =>
      createDraftCredit(invoice.id, {
        date: storedInvoiceDateSlice,
        reason: 'Midnight Vienna return',
        mode: 'FULL',
      }).expect(201),
    );

    expect(draft.body.date).toBe('2027-01-01');

    const finalized = await withClock(viennaNewYearInstant, () =>
      finalizeCredit(draft.body.id, 'aut-1068-midnight-1').expect(201),
    );

    expect(finalized.body.creditNumber).toMatch(/^GS-2027-\d{4}$/);
    expect(finalized.body.date).toBe('2027-01-01');

    const readBack = await request(app.getHttpServer())
      .get(`/api/credit-notes/${draft.body.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(readBack.body.creditNumber).toBe(finalized.body.creditNumber);
    expect(readBack.body.date).toBe('2027-01-01');

    const storedCredit = await tenantPrisma.creditNote.findFirstOrThrow({
      where: { id: draft.body.id },
    });
    const cnSnapshot = storedCredit.snapshot as {
      date: string;
      due_date: string;
      original_document: { date: string };
    };
    expect(cnSnapshot.date).toBe('2027-01-01');
    expect(cnSnapshot.due_date).toBe('2027-01-01');
    expect(cnSnapshot.original_document.date).toBe('2027-01-01');
  });

  it('AUT-1068 S4: parallel CN finalizations around midnight assign unique and gapless 2027 numbers', async () => {
    const viennaNewYearInstant = new Date('2026-12-31T23:30:00.000Z');
    const drafts: string[] = [];
    for (let index = 0; index < 5; index += 1) {
      const invoice = await finalizeSalesInvoice(
        1,
        25,
        1,
        viennaNewYearInstant,
      );
      const draft = await withClock(viennaNewYearInstant, () =>
        createDraftCredit(invoice.id, {
          date: viennaNewYearInstant.toISOString(),
          reason: `Parallel midnight credit ${index + 1}`,
          mode: 'FULL',
        }).expect(201),
      );
      drafts.push(draft.body.id as string);
    }

    const results = await withClock(viennaNewYearInstant, () =>
      Promise.all(
        drafts.map((id, index) =>
          finalizeCredit(id, `aut-1068-parallel-${index}`).expect(201),
        ),
      ),
    );

    const numbers = results
      .map((res) => res.body.creditNumber as string)
      .sort();
    expect(new Set(numbers).size).toBe(5);
    const seqValues = numbers.map((num) => {
      expect(num).toMatch(/^GS-2027-\d{4}$/);
      return Number(num.slice('GS-2027-'.length));
    });
    for (let i = 1; i < seqValues.length; i += 1) {
      expect(seqValues[i]).toBe(seqValues[i - 1] + 1);
    }
  });

  it('AUT-1068 Anti-criterion 1: existing stored invoice and credit note keep their numbers and UTC snapshot dates', async () => {
    const legalEntity = await tenantPrisma.legalEntity.findFirstOrThrow({
      select: { id: true },
    });
    const preChangeInstant = new Date('2026-12-31T23:30:00.000Z');
    const preChangeInvoice = await tenantPrisma.invoice.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: customerId,
        site_id: siteId,
        legal_entity_id: legalEntity.id,
        status: 'FINALIZED',
        invoice_number: 'RE-2026-9901',
        date: preChangeInstant,
        due_date: new Date('2027-01-14T23:30:00.000Z'),
        total_net: 100,
        total_tax: 20,
        total_gross: 120,
        snapshot: {
          schema_version: 2,
          document_kind: 'INVOICE',
          site_id: siteId,
          legal_entity_id: legalEntity.id,
          date: '2026-12-31',
          due_date: '2027-01-14',
          supply_date_from: '2026-12-31',
          supply_date_to: '2026-12-31',
          total_net: '100.00',
          total_tax: '20.00',
          total_gross: '120.00',
          items: [
            {
              id: randomUUID(),
              description: 'Oil Filter',
              quantity: '2.000',
              unit_price: '50.00',
              tax_rate: '20.00',
              net: '100.00',
              tax: '20.00',
              gross: '120.00',
            },
          ],
        },
      },
    });

    const preChangeCreditNote = await tenantPrisma.creditNote.create({
      data: {
        tenant_id: tenant.tenantId,
        original_invoice_id: preChangeInvoice.id,
        site_id: siteId,
        legal_entity_id: legalEntity.id,
        status: 'FINALIZED',
        credit_number: 'CN-2026-9901',
        date: new Date('2026-12-31T00:00:00.000Z'),
        reason: 'Pre-change UTC fixture credit',
        total_net: 100,
        total_tax: 20,
        total_gross: 120,
        snapshot: {
          schema_version: 2,
          document_kind: 'CREDIT_NOTE',
          site_id: siteId,
          legal_entity_id: legalEntity.id,
          date: '2026-12-31',
          due_date: '2026-12-31',
          supply_date_from: '2026-12-31',
          supply_date_to: '2026-12-31',
          total_net: '100.00',
          total_tax: '20.00',
          total_gross: '120.00',
          original_document: {
            id: preChangeInvoice.id,
            number: 'RE-2026-9901',
            date: '2026-12-31',
            reason: 'Pre-change UTC fixture credit',
            snapshot_version: 2,
          },
        },
      },
    });

    const invoiceRes = await request(app.getHttpServer())
      .get(`/api/sales/invoices/${preChangeInvoice.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(invoiceRes.body.invoice_number).toBe('RE-2026-9901');
    expect(invoiceRes.body.date).toBe(preChangeInstant.toISOString());

    const storedInvoice = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: preChangeInvoice.id },
    });
    const invoiceSnapshot = storedInvoice.snapshot as {
      date: string;
      due_date: string;
      supply_date_from: string;
      supply_date_to: string;
    };
    expect(invoiceSnapshot.date).toBe('2026-12-31');
    expect(invoiceSnapshot.due_date).toBe('2027-01-14');
    expect(invoiceSnapshot.supply_date_from).toBe('2026-12-31');
    expect(invoiceSnapshot.supply_date_to).toBe('2026-12-31');

    const readBack = await request(app.getHttpServer())
      .get(`/api/credit-notes/${preChangeCreditNote.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(readBack.body.creditNumber).toBe('CN-2026-9901');
    expect(readBack.body.date).toBe('2026-12-31');

    const storedCredit = await tenantPrisma.creditNote.findFirstOrThrow({
      where: { id: preChangeCreditNote.id },
    });
    const cnSnapshot = storedCredit.snapshot as {
      date: string;
      due_date: string;
      original_document: { date: string; number: string };
    };
    expect(cnSnapshot.date).toBe('2026-12-31');
    expect(cnSnapshot.due_date).toBe('2026-12-31');
    expect(cnSnapshot.original_document.date).toBe('2026-12-31');
    expect(cnSnapshot.original_document.number).toBe('RE-2026-9901');

    const preChangeCreditableInvoice = await finalizeSalesInvoice(
      2,
      50,
      1,
      preChangeInstant,
    );
    const storedCreditable = await tenantPrisma.invoice.findFirstOrThrow({
      where: { id: preChangeCreditableInvoice.id },
    });
    const creditableSnapshot = storedCreditable.snapshot as Record<
      string,
      unknown
    >;
    await tenantPrisma.invoice.update({
      where: { id: preChangeCreditableInvoice.id },
      data: {
        snapshot: {
          ...creditableSnapshot,
          date: '2026-12-31',
          supply_date_from: '2026-12-31',
          supply_date_to: '2026-12-31',
        },
      },
    });

    await createDraftCredit(preChangeCreditableInvoice.id, {
      date: '2026-12-30',
      reason: 'Before stored UTC snapshot day',
      mode: 'FULL',
    }).expect(400);

    const creditOnSnapshotDay = await withClock(
      new Date('2026-12-31T12:00:00.000Z'),
      () =>
        createDraftCredit(preChangeCreditableInvoice.id, {
          date: '2026-12-31',
          reason: 'Credit on stored UTC snapshot day',
          mode: 'FULL',
        }).expect(201),
    );
    expect(creditOnSnapshotDay.body.date).toBe('2026-12-31');
  });

  describe('audit log (AUT-4412)', () => {
    function auditRows(creditNoteId: string) {
      return tenantPrisma.auditLog.findMany({
        where: {
          tenant_id: tenant.tenantId,
          entity_type: 'CreditNote',
          entity_id: creditNoteId,
        },
        orderBy: [{ occurred_at: 'asc' }, { id: 'asc' }],
      });
    }

    function searchAudit(search: string, bearer = `Bearer ${authToken}`) {
      return request(app.getHttpServer())
        .get('/api/audit-logs')
        .query({ search, limit: 100 })
        .set('Authorization', bearer);
    }

    async function draftForNewInvoice() {
      const invoice = await finalizeSalesInvoice();
      const item = invoice.items[0] as { id: string };
      const draft = await createDraftCredit(invoice.id, {
        date: '2026-09-21',
        reason: 'Damaged part',
        mode: 'PARTIAL',
        lines: [{ originalItemId: item.id, quantity: '1' }],
      }).expect(201);
      return { invoice, item, id: draft.body.id as string };
    }

    function changeDraft(id: string, body: Record<string, unknown>) {
      return request(app.getHttpServer())
        .patch(`/api/credit-notes/${id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send(body);
    }

    function voidDraft(id: string, expectedVersion = 1) {
      return request(app.getHttpServer())
        .post(`/api/credit-notes/${id}/void`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ expectedVersion });
    }

    it('records create, draft change and finalize with user, time and old and new values, found by number', async () => {
      const generate = jest
        .spyOn(app.get(CreditNotePdfService), 'requestGenerationAfterFinalize')
        .mockResolvedValue(undefined);
      try {
        const { item, id } = await draftForNewInvoice();
        await changeDraft(id, {
          expectedVersion: 1,
          reason: 'Damaged part, two pieces',
          lines: [{ originalItemId: item.id, quantity: '2' }],
        }).expect(200);
        const finalized = await finalizeCredit(
          id,
          'aut4412-final',
          `Bearer ${authToken}`,
          2,
        ).expect(201);
        const number = finalized.body.creditNumber as string;

        const rows = await auditRows(id);
        expect(rows.map((row) => row.action)).toEqual([
          'CREATE',
          'UPDATE',
          'UPDATE',
        ]);
        for (const row of rows) {
          expect(row.actor_user_id).toBeTruthy();
          expect(row.occurred_at).toBeInstanceOf(Date);
        }
        expect(rows[0].after).toMatchObject({
          status: 'DRAFT',
          reason: 'Damaged part',
          total_gross: '60.00',
          lines: '1 × Oil Filter (50.00 / 60.00)',
        });
        expect(rows[1].diff).toMatchObject({
          reason: {
            before: 'Damaged part',
            after: 'Damaged part, two pieces',
          },
          total_gross: { before: '60.00', after: '120.00' },
          lines: {
            before: '1 × Oil Filter (50.00 / 60.00)',
            after: '2 × Oil Filter (100.00 / 120.00)',
          },
        });
        expect(rows[2].diff).toMatchObject({
          status: { before: 'DRAFT', after: 'FINALIZED' },
          credit_number: { before: null, after: number },
        });
        expect(rows[2].entity_label).toBe(number);
        // The document snapshot (customer and seller data) stays out.
        expect(Object.keys(rows[2].after as object)).not.toContain('snapshot');

        // All entries, also the draft ones without a number, are found by it.
        const found = await searchAudit(number).expect(200);
        const own = (
          found.body.data as { entityId: string; entityLabel: string }[]
        ).filter((row) => row.entityId === id);
        expect(own.map((row) => row.entityLabel)).toEqual([
          number,
          number,
          number,
        ]);

        // The PDF job's technical writes do not flood the log.
        await tenantPrisma.creditNote.updateMany({
          where: { id, tenant_id: tenant.tenantId },
          data: {
            pdf_storage_key: 'key',
            pdf_generated_at: new Date(),
            pdf_generation_error: 'boom',
          },
        });
        expect(await auditRows(id)).toHaveLength(3);
      } finally {
        generate.mockRestore();
      }
    });

    it('records voiding a draft; a rejected or unchanged write records nothing', async () => {
      const { id } = await draftForNewInvoice();
      await changeDraft(id, { expectedVersion: 1 }).expect(200);
      await voidDraft(id, 1).expect(409);
      expect(await auditRows(id)).toHaveLength(1);

      await voidDraft(id, 2).expect(201);

      const rows = await auditRows(id);
      expect(rows).toHaveLength(2);
      expect(rows[1].actor_user_id).toBeTruthy();
      expect(rows[1].diff).toEqual({
        status: { before: 'DRAFT', after: 'VOID' },
      });
    });

    it('writes the entry in the transaction of the change: without the entry nothing changes', async () => {
      const { id, invoice } = await draftForNewInvoice();
      const notesBefore = await tenantPrisma.creditNote.count({
        where: { original_invoice_id: invoice.id },
      });
      await prisma.$executeRawUnsafe(`
        CREATE FUNCTION aut4412_reject_audit() RETURNS trigger AS $$
        BEGIN
          IF NEW.entity_type = 'CreditNote' THEN RAISE EXCEPTION 'aut4412'; END IF;
          RETURN NEW;
        END $$ LANGUAGE plpgsql
      `);
      await prisma.$executeRawUnsafe(`
        CREATE TRIGGER aut4412_reject_audit BEFORE INSERT ON audit_logs
        FOR EACH ROW EXECUTE FUNCTION aut4412_reject_audit()
      `);
      try {
        await createDraftCredit(invoice.id, {
          date: '2026-09-21',
          reason: 'Second',
          mode: 'FULL',
        }).expect(500);
        await changeDraft(id, { expectedVersion: 1, reason: 'Other' }).expect(
          500,
        );
        await finalizeCredit(id, 'aut4412-rollback').expect(500);
        await voidDraft(id).expect(500);
      } finally {
        await prisma.$executeRawUnsafe(
          'DROP TRIGGER aut4412_reject_audit ON audit_logs',
        );
        await prisma.$executeRawUnsafe('DROP FUNCTION aut4412_reject_audit()');
      }

      expect(
        await tenantPrisma.creditNote.count({
          where: { original_invoice_id: invoice.id },
        }),
      ).toBe(notesBefore);
      expect(
        await tenantPrisma.creditNote.findFirstOrThrow({ where: { id } }),
      ).toMatchObject({
        status: 'DRAFT',
        version: 1,
        reason: 'Damaged part',
        credit_number: null,
      });
    });

    it('keeps the entries inside their tenant', async () => {
      const { id } = await draftForNewInvoice();
      const other = await createTestTenant(prisma, 'aut4412-other');

      const found = await searchAudit(
        id,
        `Bearer ${createTestAuthToken(authService, other)}`,
      ).expect(200);

      expect(found.body.data).toEqual([]);
      const own = await searchAudit(id).expect(200);
      expect(own.body.data).toHaveLength(1);
    });
  });
});
