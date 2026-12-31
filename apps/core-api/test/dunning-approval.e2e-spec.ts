import type { INestApplication } from '@nestjs/common';
import { PaymentMethod, PaymentStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { DunningApprovalService } from '../src/finance/dunning/notice/dunning-approval.service.js';
import type { DunningApprovalDto } from '../src/finance/dunning/notice/dunning-notice.dto.js';
import {
  addDays,
  viennaToday,
} from '../src/finance/receivables/receivables-bucket.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { bankFixture } from './support/bank-reconciliation-fixture.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createSiteMemberBearer,
  resolveTestMainSiteId,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

type Position = { invoiceId: string; level: number };

describe('Dunning approval (e2e)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let fixture: Awaited<ReturnType<typeof bankFixture>>;
  let tenantId: string;
  let admin: string;
  let accounting: string;
  let sales: string;
  let today: string;
  let seq = 0;

  const setDunning = (enabled: boolean) =>
    prisma.financeSettings.update({
      where: { tenant_id: tenantId },
      data: { dunning_enabled: enabled },
    });

  const customer = async (type: 'PRIVATE' | 'COMPANY' = 'PRIVATE') =>
    (
      await prisma.customer.create({
        data: {
          tenant_id: tenantId,
          type,
          first_name: 'Erika',
          last_name: `Muster${(seq += 1)}`,
          company_name: type === 'COMPANY' ? `Firma ${seq} GmbH` : null,
          address_street: 'Ring 1',
          address_zip: '1010',
          address_city: 'Wien',
        },
      })
    ).id;

  /** Open invoice due `overdue` days before today, issued 14 days before its due day. */
  const invoice = async (
    customerId: string,
    overdue = 22,
    client = fixture,
  ) => {
    const created = await client.invoice(`RE-APR-${(seq += 1)}`, 100);
    const due = addDays(today, -overdue);
    return prisma.invoice.update({
      where: { id: created.id },
      data: {
        customer_id: customerId,
        due_date: new Date(`${due}T12:00:00.000Z`),
        date_day: new Date(`${addDays(due, -14)}T00:00:00.000Z`),
      },
    });
  };

  const paymentData = (invoiceId: string, status: PaymentStatus) => ({
    ...fixture.ownership,
    site_id: fixture.site.id,
    invoice_id: invoiceId,
    status,
    method: PaymentMethod.CASH,
    amount: 100,
    currency: 'EUR',
    idempotency_key: `apr:${randomUUID()}`,
    request_hash: 'apr-hash',
  });

  const approve = (
    positions: Position[],
    options: { key?: string | null; auth?: string } = {},
  ) => {
    const req = request(app.getHttpServer())
      .post('/api/finance/dunning/approve')
      .set('Authorization', options.auth ?? admin);
    if (options.key !== null) {
      void req.set('Idempotency-Key', options.key ?? randomUUID());
    }
    return req.send({
      legalEntityId: fixture.ownership.legal_entity_id,
      positions,
    });
  };

  const approved = async (positions: Position[], key?: string) =>
    (await approve(positions, { key }).expect(200)).body as DunningApprovalDto;

  const noticesFor = (invoiceId: string) =>
    prisma.dunningNoticePosition.findMany({
      where: { tenant_id: tenantId, invoice_id: invoiceId },
    });

  const storedNotice = (id: string) =>
    prisma.dunningNotice.findFirstOrThrow({
      where: { tenant_id: tenantId, id },
    });

  const bookingCounts = async () => ({
    invoices: await prisma.invoice.count({ where: { tenant_id: tenantId } }),
    payments: await prisma.payment.count({ where: { tenant_id: tenantId } }),
    creditNotes: await prisma.creditNote.count({
      where: { tenant_id: tenantId },
    }),
    exports: await prisma.accountingExport.count({
      where: { tenant_id: tenantId },
    }),
  });

  beforeAll(async () => {
    app = await createE2eApp();
    base = app.get(PrismaService);
    const tenant = await createTestTenant(base, 'dunning-approval');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(base, tenantId);
    fixture = await bankFixture(prisma, tenantId);
    const auth = app.get(AuthService);
    admin = `Bearer ${createTestAuthToken(auth, tenant)}`;
    accounting = await createSiteMemberBearer(
      base,
      auth,
      tenant,
      'ACCOUNTING',
      await resolveTestMainSiteId(base, tenant.tenantId),
    );
    sales = await createMemberBearer(base, auth, tenant, 'SALES');
    today = viennaToday();
    await fixture.enable(false);
    await setDunning(true);
    // Approval needs somewhere to pay to (AUT-1084).
    await prisma.legalEntity.update({
      where: { id: fixture.ownership.legal_entity_id },
      data: { iban: fixture.receivingIban },
    });
  });

  afterAll(async () => {
    if (!app) return;
    try {
      await cleanupTestTenantGraph(base, tenantId);
    } finally {
      await teardownTestApp(app, base);
    }
  });

  it('answers 404 when the flag is off and 200 when it is on', async () => {
    const position = {
      invoiceId: (await invoice(await customer())).id,
      level: 1,
    };
    await setDunning(false);
    await approve([position]).expect(404);
    expect(await noticesFor(position.invoiceId)).toHaveLength(0);
    await setDunning(true);
    await approve([position]).expect(200);
  });

  it('lets only the accounting members the business chose approve', async () => {
    const position = {
      invoiceId: (await invoice(await customer())).id,
      level: 1,
    };
    await approve([position], { auth: accounting }).expect(403);
    const grant = (canApproveDunning: boolean) =>
      prisma.tenantMember.updateMany({
        where: { tenant_id: tenantId, role: 'ACCOUNTING' },
        data: { can_approve_dunning: canApproveDunning },
      });
    await grant(true);
    try {
      await approve([position], { auth: sales }).expect(403);
      await approve([position], { auth: accounting }).expect(200);
    } finally {
      await grant(false);
    }
  });

  it('allows Owner/Admin only without the grant and validates the request', async () => {
    const position = { invoiceId: randomUUID(), level: 1 };
    await approve([position], { auth: accounting }).expect(403);
    await approve([position], { auth: sales }).expect(403);
    await approve([position], { key: null }).expect(400);
    await approve([]).expect(400);
    await approve([position, position]).expect(400);
  });

  it('creates one notice per customer with a frozen snapshot, number, deadline and AT retention', async () => {
    const companyId = await customer('COMPANY');
    const first = await invoice(companyId);
    const second = await invoice(companyId, 23);
    const before = await bookingCounts();

    const result = await approved([
      { invoiceId: first.id, level: 1 },
      { invoiceId: second.id, level: 1 },
    ]);

    expect(result.dropped).toEqual([]);
    expect(result.notices).toHaveLength(1);
    const [notice] = result.notices;
    expect(notice).toMatchObject({
      level: 1,
      noticeDate: today,
      newDeadline: addDays(today, 7),
      retainUntil: `${Number(today.slice(0, 4)) + 7}-12-31`,
      language: 'de',
      outstandingTotal: '200.00',
      fee: '80.00',
      total: '280.00',
    });
    expect(notice.noticeNumber).toMatch(
      new RegExp(`^MA-${today.slice(0, 4)}-\\d{4}$`),
    );
    const snapshot = (await storedNotice(notice.id)).snapshot as Record<
      string,
      unknown
    >;
    // The exact key sets: no interest field, and no tax rate or amount next to the fee.
    expect(Object.keys(snapshot).sort()).toEqual([
      'branding',
      'customer',
      'fee',
      'language',
      'level',
      'new_deadline',
      'notice_date',
      'notice_number',
      'outstanding_total',
      'positions',
      'schema_version',
      'seller',
      'text',
      'total',
    ]);
    const positions = snapshot.positions as Array<Record<string, unknown>>;
    expect(Object.keys(positions[0]).sort()).toEqual([
      'due_date',
      'fee',
      'invoice_date',
      'invoice_id',
      'invoice_number',
      'level',
      'outstanding',
    ]);
    // Nothing is booked: no payment, invoice, credit note or export row.
    expect(await bookingCounts()).toEqual(before);
    expect(
      await prisma.auditLog.count({
        where: {
          tenant_id: tenantId,
          entity_type: 'DunningNotice',
          entity_id: notice.id,
        },
      }),
    ).toBe(1);
  });

  it('does not dun an invoice paid between proposal and approval', async () => {
    const paid = await invoice(await customer());
    const open = await invoice(await customer());
    await prisma.payment.create({
      data: paymentData(paid.id, PaymentStatus.SETTLED),
    });

    const result = await approved([
      { invoiceId: paid.id, level: 1 },
      { invoiceId: open.id, level: 1 },
    ]);

    expect(result.dropped).toEqual([
      {
        invoiceId: paid.id,
        invoiceNumber: paid.invoice_number,
        reason: 'PAID',
      },
    ]);
    expect(result.notices.map((n) => n.positions[0].invoiceId)).toEqual([
      open.id,
    ]);
    expect(await noticesFor(paid.id)).toHaveLength(0);
  });

  it('waits for a payment that is being booked during approval, then drops the invoice', async () => {
    const racing = await invoice(await customer());
    let release!: () => void;
    let inserted!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const started = new Promise<void>((resolve) => (inserted = resolve));
    const payment = runWithTenantContext(tenantId, () =>
      base.$transaction(
        async (tx) => {
          await tx.payment.create({
            data: paymentData(racing.id, PaymentStatus.SETTLED),
          });
          inserted();
          await held;
        },
        { timeout: 20_000 },
      ),
    );
    await started;
    const approval = approved([{ invoiceId: racing.id, level: 1 }]);
    await new Promise((resolve) => setTimeout(resolve, 500));
    release();
    await payment;

    const result = await approval;
    expect(result.notices).toEqual([]);
    expect(result.dropped).toMatchObject([{ reason: 'PAID' }]);
  });

  it('drops blocked, pending and level-changed positions with a reason', async () => {
    const blockedCustomer = await customer();
    const blocked = await invoice(blockedCustomer);
    const pending = await invoice(await customer());
    const changed = await invoice(await customer(), 40);
    await prisma.customerDunningBlock.create({
      data: {
        tenant_id: tenantId,
        customer_id: blockedCustomer,
        reason: 'COMPLAINT',
      },
    });
    await prisma.payment.create({
      data: paymentData(pending.id, PaymentStatus.PENDING),
    });

    const result = await approved(
      [blocked, pending, changed].map((row) => ({
        invoiceId: row.id,
        // Level 2 is reached by days, but without a sent level 1 the proposal stays at 1.
        level: row === changed ? 2 : 1,
      })),
    );

    expect(result.notices).toEqual([]);
    expect(result.dropped.map((d) => d.reason)).toEqual([
      'BLOCKED',
      'PAYMENT_PENDING',
      'LEVEL_CHANGED',
    ]);
  });

  it('creates no duplicate notice when the approval is retried', async () => {
    const row = await invoice(await customer());
    const positions = [{ invoiceId: row.id, level: 1 }];
    const key = randomUUID();

    const first = await approved(positions, key);
    const retry = await approved(positions, key);

    expect(retry).toEqual(first);
    expect(await noticesFor(row.id)).toHaveLength(1);
    await approve([{ invoiceId: row.id, level: 2 }], { key }).expect(409);
    // A new key for the same level finds the earlier notice.
    const again = await approved(positions);
    expect(again.notices).toEqual([]);
    expect(again.dropped).toMatchObject([{ reason: 'ALREADY_NOTICED' }]);
    expect(await noticesFor(row.id)).toHaveLength(1);
  });

  it('keeps the snapshot when master data and settings change afterwards', async () => {
    const customerId = await customer();
    const row = await invoice(customerId);
    const key = randomUUID();
    const positions = [{ invoiceId: row.id, level: 1 }];
    const first = await approved(positions, key);
    const stored = await storedNotice(first.notices[0].id);

    await prisma.customer.update({
      where: { id: customerId },
      data: { last_name: 'Neu', address_city: 'Graz' },
    });
    await prisma.dunningLevel.create({
      data: {
        tenant_id: tenantId,
        level: 1,
        days_after_due: 10,
        payment_deadline_days: 30,
        text_de: 'Neu',
        text_en: 'New',
      },
    });
    try {
      expect((await storedNotice(stored.id)).snapshot).toEqual(stored.snapshot);
      expect(await approved(positions, key)).toEqual(first);
    } finally {
      await prisma.dunningLevel.deleteMany({ where: { tenant_id: tenantId } });
    }
  });

  it('restarts the number series with the Vienna year (31.12 23:30 Vienna)', async () => {
    const year = Number(today.slice(0, 4)) + 1;
    const service = app.get(DunningApprovalService);
    const approveAt = async (instant: string) => {
      const row = await invoice(await customer());
      const result = await runWithTenantContext(
        tenantId,
        () =>
          service.approve(
            {
              legalEntityId: fixture.ownership.legal_entity_id,
              positions: [{ invoiceId: row.id, level: 1 }],
            },
            randomUUID(),
            new Date(instant),
          ),
        { userId: `e2e-user-${tenantId}` },
      );
      return result.notices[0];
    };

    // 22:30Z is 23:30 in Vienna; 23:30Z is already 00:30 on 1 January.
    const first = await approveAt(`${year}-12-31T22:30:00.000Z`);
    const second = await approveAt(`${year}-12-31T22:45:00.000Z`);
    const next = await approveAt(`${year}-12-31T23:30:00.000Z`);

    expect(first.noticeNumber).toBe(`MA-${year}-0001`);
    expect(second.noticeNumber).toBe(`MA-${year}-0002`);
    expect(next.noticeNumber).toBe(`MA-${year + 1}-0001`);
    expect(next.noticeDate).toBe(`${year + 1}-01-01`);
  });

  it('stores one 40 EUR flat fee when two approvals of a company invoice run in parallel', async () => {
    const row = await invoice(await customer('COMPANY'));
    const positions = [{ invoiceId: row.id, level: 1 }];

    const results = await Promise.all([
      approved(positions),
      approved(positions),
    ]);

    expect(results.flatMap((r) => r.notices).map((n) => n.fee)).toEqual([
      '40.00',
    ]);
    const stored = await noticesFor(row.id);
    expect(stored.filter((p) => p.holds_b2b_flat_fee)).toHaveLength(1);
  });

  it('stores no second flat fee on a later notice, and frees it only by cancellation', async () => {
    const row = await invoice(await customer('COMPANY'));
    const first = (await approved([{ invoiceId: row.id, level: 1 }]))
      .notices[0];
    const due = addDays(today, -40);
    await prisma.invoice.update({
      where: { id: row.id },
      data: {
        due_date: new Date(`${due}T12:00:00.000Z`),
        date_day: new Date(`${addDays(due, -14)}T00:00:00.000Z`),
      },
    });

    // AUT-1083: level 2 follows only after level 1 is sent and its deadline has passed.
    await request(app.getHttpServer())
      .post(`/api/finance/dunning/notices/${first.id}/send`)
      .set('Authorization', admin)
      .send({ channel: 'POST' })
      .expect(200);
    const second = (
      await runWithTenantContext(
        tenantId,
        () =>
          app.get(DunningApprovalService).approve(
            {
              legalEntityId: fixture.ownership.legal_entity_id,
              positions: [{ invoiceId: row.id, level: 2 }],
            },
            randomUUID(),
            new Date(`${addDays(today, 9)}T12:00:00.000Z`),
          ),
        { userId: `e2e-user-${tenantId}` },
      )
    ).notices[0];
    expect(second.fee).toBeNull();
    expect(second.total).toBe('100.00');
    // The database refuses a second holder, whatever the service does.
    const [later] = (await noticesFor(row.id)).filter(
      (p) => !p.holds_b2b_flat_fee,
    );
    await expect(
      prisma.dunningNoticePosition.create({
        data: {
          tenant_id: tenantId,
          notice_id: (
            await prisma.dunningNotice.create({
              data: {
                ...(await storedNotice(later.notice_id)),
                id: randomUUID(),
                notice_number: `MA-TEST-${randomUUID()}`,
                snapshot: {},
              },
            })
          ).id,
          invoice_id: row.id,
          level: 3,
          holds_b2b_flat_fee: true,
        },
      }),
    ).rejects.toThrow(/unique/i);

    await prisma.dunningNotice.update({
      where: { id: first.id },
      data: { cancelled_at: new Date() },
    });
    expect((await storedNotice(first.id)).snapshot).toBeTruthy();
    expect(
      (await noticesFor(row.id)).filter((p) => p.holds_b2b_flat_fee),
    ).toHaveLength(0);
  });

  it('DE: charges the fee only after a sent notice whose deadline passed; a cancelled one does not count (AUT-4872)', async () => {
    const entityWhere = { id: fixture.ownership.legal_entity_id };
    const approveOn = (invoiceId: string, level: number, inDays: number) =>
      runWithTenantContext(
        tenantId,
        () =>
          app.get(DunningApprovalService).approve(
            {
              legalEntityId: fixture.ownership.legal_entity_id,
              positions: [{ invoiceId, level }],
            },
            randomUUID(),
            new Date(`${addDays(today, inDays)}T12:00:00.000Z`),
          ),
        { userId: `e2e-user-${tenantId}` },
      );
    const change = (noticeId: string, action: string, body: object) =>
      request(app.getHttpServer())
        .post(`/api/finance/dunning/notices/${noticeId}/${action}`)
        .set('Authorization', admin)
        .send(body)
        .expect(200);
    const send = (noticeId: string) =>
      change(noticeId, 'send', { channel: 'POST' });

    const reminded = await invoice(await customer('COMPANY'), 14);
    const cancelled = await invoice(await customer('COMPANY'), 14);
    await prisma.legalEntity.update({
      where: entityWhere,
      data: { country_iso: 'DE' },
    });
    try {
      // Payment reminder today, deadline in 7 days; on day 8 the invoices are 22 days overdue.
      for (const row of [reminded, cancelled]) {
        const [reminder] = (await approveOn(row.id, 0, 0)).notices;
        await send(reminder.id);
        if (row === cancelled) {
          await change(reminder.id, 'cancel', { reason: 'Falsch adressiert' });
        }
      }

      const [charged] = (await approveOn(reminded.id, 1, 8)).notices;
      expect(charged).toMatchObject({ fee: '40.00', total: '140.00' });
      const [free] = (await approveOn(cancelled.id, 1, 8)).notices;
      expect(free).toMatchObject({ fee: null, total: '100.00' });

      // The letter without the fee does not use it up: level 2 carries it.
      await send(free.id);
      const [second] = (await approveOn(cancelled.id, 2, 22)).notices;
      expect(second).toMatchObject({ fee: '40.00', total: '140.00' });
    } finally {
      await prisma.legalEntity.update({
        where: entityWhere,
        data: { country_iso: 'AT' },
      });
    }
  });

  it('refuses to delete or change a retained notice; a cancelled one stays stored', async () => {
    const row = await invoice(await customer());
    const notice = (await approved([{ invoiceId: row.id, level: 1 }]))
      .notices[0];

    await request(app.getHttpServer())
      .delete(`/api/finance/dunning/notices/${notice.id}`)
      .set('Authorization', admin)
      .expect(404);
    await expect(
      prisma.dunningNotice.delete({ where: { id: notice.id } }),
    ).rejects.toThrow(/retained/i);
    await expect(
      prisma.dunningNoticePosition.deleteMany({
        where: { tenant_id: tenantId, notice_id: notice.id },
      }),
    ).rejects.toThrow(/retained/i);
    await expect(
      prisma.invoice.delete({ where: { id: row.id } }),
    ).rejects.toThrow();
    await expect(
      prisma.dunningNotice.update({
        where: { id: notice.id },
        data: { retain_until: new Date(0) },
      }),
    ).rejects.toThrow(/immutable/i);

    await prisma.dunningNotice.update({
      where: { id: notice.id },
      data: { cancelled_at: new Date() },
    });
    await expect(
      prisma.dunningNotice.delete({ where: { id: notice.id } }),
    ).rejects.toThrow(/retained/i);
    expect((await storedNotice(notice.id)).cancelled_at).not.toBeNull();
  });

  it('keeps a DE notice until the end of the year plus 8', async () => {
    const entityWhere = { id: fixture.ownership.legal_entity_id };
    const row = await invoice(await customer());
    await prisma.legalEntity.update({
      where: entityWhere,
      data: { country_iso: 'DE' },
    });
    try {
      const result = await approved([{ invoiceId: row.id, level: 1 }]);
      expect(result.notices[0].retainUntil).toBe(
        `${Number(today.slice(0, 4)) + 8}-12-31`,
      );
    } finally {
      await prisma.legalEntity.update({
        where: entityWhere,
        data: { country_iso: 'AT' },
      });
    }
  });
});
