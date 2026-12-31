import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { DunningApprovalService } from '../src/finance/dunning/notice/dunning-approval.service.js';
import { DunningProposalService } from '../src/finance/dunning/proposal/dunning-proposal.service.js';
import {
  addDays,
  viennaToday,
} from '../src/finance/receivables/receivables-bucket.js';
import { viennaMidnightUtc } from '../src/finance/receivables/receivables-items.js';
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

describe('Dunning notice status and level progression (e2e)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let fixture: Awaited<ReturnType<typeof bankFixture>>;
  let tenantId: string;
  let ownerUid: string;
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

  /** A customer with one open invoice that reached level 1 (due 22 days ago). */
  const dunnable = async () => {
    const customerId = (
      await prisma.customer.create({
        data: {
          tenant_id: tenantId,
          type: 'PRIVATE',
          first_name: 'Erika',
          last_name: `Muster${(seq += 1)}`,
        },
      })
    ).id;
    const created = await fixture.invoice(`RE-STA-${(seq += 1)}`, 100);
    await prisma.invoice.update({
      where: { id: created.id },
      data: { customer_id: customerId },
    });
    await setOverdue(created.id, 22);
    return { customerId, invoiceId: created.id };
  };

  const setOverdue = (invoiceId: string, days: number) => {
    const due = addDays(today, -days);
    return prisma.invoice.update({
      where: { id: invoiceId },
      data: {
        due_date: new Date(`${due}T12:00:00.000Z`),
        date_day: new Date(`${addDays(due, -14)}T00:00:00.000Z`),
      },
    });
  };

  /** Instant inside the Vienna day `today + days`, `minutes` after its midnight. */
  const viennaInstant = (days: number, minutes: number) =>
    new Date(
      viennaMidnightUtc(addDays(today, days)).getTime() + minutes * 60_000,
    );

  const approve = async (invoiceId: string, level: number, now = new Date()) =>
    (
      await runWithTenantContext(
        tenantId,
        () =>
          app.get(DunningApprovalService).approve(
            {
              legalEntityId: fixture.ownership.legal_entity_id,
              positions: [{ invoiceId, level }],
            },
            randomUUID(),
            now,
          ),
        { userId: ownerUid },
      )
    ).notices[0];

  const proposedLevel = async (invoiceId: string, now = new Date()) => {
    // The proposal is limited to the sites of the signed-in member.
    const proposal = await runWithTenantContext(
      tenantId,
      () =>
        app
          .get(DunningProposalService)
          .propose({ legalEntityId: fixture.ownership.legal_entity_id }, now),
      { userId: ownerUid },
    );
    return proposal.notices
      .flatMap((notice) => notice.positions)
      .find((position) => position.invoiceId === invoiceId)?.level;
  };

  const http = () => request(app.getHttpServer());
  const send = (id: string, auth = admin) =>
    http()
      .post(`/api/finance/dunning/notices/${id}/send`)
      .set('Authorization', auth)
      .send({ channel: 'POST' });
  const cancel = (id: string, reason = 'Sent in error', auth = admin) =>
    http()
      .post(`/api/finance/dunning/notices/${id}/cancel`)
      .set('Authorization', auth)
      .send({ reason });
  const history = (query: Record<string, string>, auth = admin) =>
    http()
      .get('/api/finance/dunning/notices')
      .query(query)
      .set('Authorization', auth);
  const timeline = async (customerId: string, auth = admin) =>
    (
      await http()
        .get(`/api/customers/${customerId}/activity`)
        .query({ types: 'dunning_notice' })
        .set('Authorization', auth)
        .expect(200)
    ).body.data as Array<Record<string, unknown>>;

  const level = async (invoiceId: string) =>
    (
      await prisma.invoiceDunningState.findFirst({
        where: { tenant_id: tenantId, invoice_id: invoiceId },
      })
    )?.current_level;
  const invoiceUpdatedAt = async (id: string) =>
    (
      await prisma.invoice.findFirstOrThrow({
        where: { tenant_id: tenantId, id },
      })
    ).updatedAt;

  beforeAll(async () => {
    app = await createE2eApp();
    base = app.get(PrismaService);
    const tenant = await createTestTenant(base, 'dunning-status');
    tenantId = tenant.tenantId;
    ownerUid = tenant.firebaseUid;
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

  it('answers 404 on every status endpoint while the flag is off and 200 when on', async () => {
    const { customerId, invoiceId } = await dunnable();
    const notice = await approve(invoiceId, 1);
    await setDunning(false);
    await history({ customerId }).expect(404);
    await send(notice.id).expect(404);
    await cancel(notice.id).expect(404);
    await setDunning(true);
    await history({ customerId }).expect(200);
    await send(notice.id).expect(200);
    await cancel(notice.id).expect(200);
  });

  it('lets accounting read the history but not send or cancel; SALES gets 403', async () => {
    const id = randomUUID();
    await history({ customerId: id }, accounting).expect(200);
    await history({ customerId: id }, sales).expect(403);
    for (const auth of [accounting, sales]) {
      await send(id, auth).expect(403);
      await cancel(id, 'x', auth).expect(403);
    }
  });

  it('lists the latest notices with the customer name (work list)', async () => {
    const { customerId, invoiceId } = await dunnable();
    const notice = await approve(invoiceId, 1);
    const listed = await history({ recent: 'true' }).expect(200);
    expect(listed.body[0]).toMatchObject({ id: notice.id, customerId });
    expect(listed.body[0].customerName).not.toBe('');
  });

  it('undoes a whole approval or nothing of it, and can be repeated', async () => {
    const first = await dunnable();
    const second = await dunnable();
    const approval = await runWithTenantContext(
      tenantId,
      () =>
        app.get(DunningApprovalService).approve(
          {
            legalEntityId: fixture.ownership.legal_entity_id,
            positions: [first, second].map(({ invoiceId }) => ({
              invoiceId,
              level: 1,
            })),
          },
          randomUUID(),
        ),
      { userId: ownerUid },
    );
    const [kept, sent] = approval.notices;
    const undo = (auth = admin) =>
      http()
        .post(`/api/finance/dunning/approvals/${approval.approvalId}/undo`)
        .set('Authorization', auth)
        .send({ reason: 'Undo' });
    const statusOf = async (id: string) =>
      (await history({ recent: 'true' }).expect(200)).body.find(
        (row: { id: string }) => row.id === id,
      ).status;

    await undo(accounting).expect(403);
    await send(sent.id).expect(200);
    const refused = await undo().expect(409);
    expect(refused.body.code).toBe('DUNNING_NOTICE_ALREADY_SENT');
    expect(await statusOf(kept.id)).toBe('APPROVED');

    await cancel(sent.id).expect(200);
    expect((await undo().expect(200)).body).toHaveLength(1);
    expect(await statusOf(kept.id)).toBe('CANCELLED');
    expect((await undo().expect(200)).body).toHaveLength(0);
  });

  it('shows level and block in the open items only while dunning is on', async () => {
    const { invoiceId } = await dunnable();
    await send((await approve(invoiceId, 1)).id).expect(200);
    const items = async (query: Record<string, string>) =>
      (
        await http()
          .get('/api/finance/receivables')
          .query(query)
          .set('Authorization', admin)
          .expect(200)
      ).body.data as Array<Record<string, unknown>>;
    const row = async (query: Record<string, string> = {}) =>
      (await items({ limit: '100', ...query })).find(
        (entry) => entry.id === invoiceId,
      );

    expect(await row({ dunningLevel: '1' })).toMatchObject({
      dunningLevel: 1,
      dunningBlocked: false,
    });
    expect(await row({ dunningLevel: '2' })).toBeUndefined();
    expect(await row({ dunningBlocked: 'true' })).toBeUndefined();
    await http()
      .put(`/api/dunning/invoices/${invoiceId}/block`)
      .set('Authorization', accounting)
      .send({ reason: 'COMPLAINT' })
      .expect(200);
    expect(await row({ dunningBlocked: 'true' })).toMatchObject({
      dunningBlocked: true,
    });

    await setDunning(false);
    const off = await row({ dunningLevel: '2' });
    expect(off).toBeDefined();
    expect(off).not.toHaveProperty('dunningLevel');
    expect(off).not.toHaveProperty('dunningBlocked');
    await setDunning(true);
  });

  it('refuses unknown notices, invalid input and repeated transitions', async () => {
    const { invoiceId } = await dunnable();
    const notice = await approve(invoiceId, 1);
    await history({}).expect(400);
    await history({ recent: 'yes' }).expect(400);
    await send(randomUUID()).expect(404);
    await cancel(randomUUID()).expect(404);
    await http()
      .post(`/api/finance/dunning/notices/${notice.id}/send`)
      .set('Authorization', admin)
      .send({ channel: 'PIGEON' })
      .expect(400);
    await cancel(notice.id, '   ').expect(400);
    await send(notice.id).expect(200);
    const again = await send(notice.id).expect(409);
    expect(again.body.code).toBe('DUNNING_NOTICE_ALREADY_SENT');
    await cancel(notice.id).expect(200);
    for (const attempt of [send, cancel]) {
      expect((await attempt(notice.id).expect(409)).body.code).toBe(
        'DUNNING_NOTICE_CANCELLED',
      );
    }
  });

  it('answers an empty history for a customer without notices', async () => {
    const { customerId } = await dunnable();
    expect((await history({ customerId }).expect(200)).body).toEqual([]);
    expect(await timeline(customerId)).toEqual([]);
  });

  it('never proposes level 2 while level 1 is not sent', async () => {
    const { invoiceId } = await dunnable();
    await approve(invoiceId, 1);
    await setOverdue(invoiceId, 40);
    expect(await proposedLevel(invoiceId)).toBeUndefined();
    expect(
      await proposedLevel(invoiceId, viennaInstant(60, 30)),
    ).toBeUndefined();
    expect(await approve(invoiceId, 2)).toBeUndefined();
    expect(await level(invoiceId)).toBeUndefined();
  });

  it('proposes level 2 from the Vienna day after the deadline of the sent level 1', async () => {
    const { invoiceId } = await dunnable();
    const notice = await approve(invoiceId, 1);
    const before = await invoiceUpdatedAt(invoiceId);
    const sent = await send(notice.id).expect(200);
    expect(sent.body).toMatchObject({
      status: 'SENT',
      sentChannel: 'POST',
      newDeadline: addDays(today, 7),
    });
    expect(await level(invoiceId)).toBe(1);
    expect(await invoiceUpdatedAt(invoiceId)).toEqual(before);
    // Level 2 is reached by days; only the deadline of level 1 holds it back.
    await setOverdue(invoiceId, 40);
    // 23:30 Vienna on the deadline day, then 00:30 Vienna on the next one.
    expect(
      await proposedLevel(invoiceId, viennaInstant(8, -30)),
    ).toBeUndefined();
    expect(await proposedLevel(invoiceId, viennaInstant(8, 30))).toBe(2);
  });

  it('falls back one level on cancellation, keeps the record with its reason and audits it', async () => {
    const { customerId, invoiceId } = await dunnable();
    const first = await approve(invoiceId, 1);
    await send(first.id).expect(200);
    await setOverdue(invoiceId, 40);
    const later = viennaInstant(8, 30);
    const second = await approve(invoiceId, 2, later);
    await send(second.id).expect(200);
    expect(await level(invoiceId)).toBe(2);
    const before = await invoiceUpdatedAt(invoiceId);

    const cancelled = await cancel(second.id, '  Wrong address  ').expect(200);

    expect(cancelled.body).toMatchObject({
      status: 'CANCELLED',
      cancelReason: 'Wrong address',
    });
    expect(await level(invoiceId)).toBe(1);
    expect(await proposedLevel(invoiceId, later)).toBe(2);
    expect(await invoiceUpdatedAt(invoiceId)).toEqual(before);
    const listed = await history({ invoiceId }).expect(200);
    expect(
      (listed.body as Array<{ id: string; status: string }>).map((entry) => [
        entry.id,
        entry.status,
      ]),
    ).toEqual([
      [second.id, 'CANCELLED'],
      [first.id, 'SENT'],
    ]);
    expect((await history({ customerId }).expect(200)).body).toHaveLength(2);
    const audit = await prisma.auditLog.findMany({
      where: {
        tenant_id: tenantId,
        entity_type: 'DunningNotice',
        entity_id: second.id,
        action: 'UPDATE',
      },
    });
    expect(audit).toHaveLength(2);
    expect(JSON.stringify(audit)).toContain('Wrong address');
  });

  it.each(['APPROVED', 'SENT'])(
    'proposes level 1 again after level 1 was cancelled from %s, never level 2',
    async (from) => {
      const { invoiceId } = await dunnable();
      const first = await approve(invoiceId, 1);
      if (from === 'SENT') await send(first.id).expect(200);
      await setOverdue(invoiceId, 60);
      await cancel(first.id).expect(200);

      const later = viennaInstant(8, 30);
      expect(await proposedLevel(invoiceId, later)).toBe(1);
      expect(await approve(invoiceId, 2, later)).toBeUndefined();
      expect((await approve(invoiceId, 1, later)).level).toBe(1);
    },
  );

  it('proposes level 1 for a long overdue invoice without any notice', async () => {
    const { invoiceId } = await dunnable();
    await setOverdue(invoiceId, 60);
    expect(await proposedLevel(invoiceId)).toBe(1);
  });

  it('refuses to cancel level 1 while level 2 stands on it', async () => {
    const { invoiceId } = await dunnable();
    const first = await approve(invoiceId, 1);
    await send(first.id).expect(200);
    await setOverdue(invoiceId, 40);
    const second = await approve(invoiceId, 2, viennaInstant(8, 30));

    const refused = await cancel(first.id).expect(409);
    expect(refused.body.code).toBe('DUNNING_NOTICE_HAS_LATER');
    expect(await level(invoiceId)).toBe(1);

    await cancel(second.id).expect(200);
    await cancel(first.id).expect(200);
    expect(await level(invoiceId)).toBe(0);
  });

  it('hides the notices of another tenant on send, cancel and history', async () => {
    const { customerId, invoiceId } = await dunnable();
    const notice = await approve(invoiceId, 1);
    const other = await createTestTenant(base, 'dunning-status-other');
    const otherPrisma = createTenantAwarePrisma(base, other.tenantId);
    await otherPrisma.financeSettings.create({
      data: {
        tenant_id: other.tenantId,
        workshop_order_prefix: 'WO-',
        dunning_enabled: true,
      },
    });
    const outsider = `Bearer ${createTestAuthToken(app.get(AuthService), other)}`;
    try {
      await send(notice.id, outsider).expect(404);
      await cancel(notice.id, 'x', outsider).expect(404);
      const queries: Record<string, string>[] = [{ customerId }, { invoiceId }];
      for (const query of queries) {
        expect((await history(query, outsider).expect(200)).body).toEqual([]);
      }
    } finally {
      await cleanupTestTenantGraph(base, other.tenantId);
    }
  });

  it('keeps dunning entries out of the timeline for a role without finance.dunning.run', async () => {
    const { customerId, invoiceId } = await dunnable();
    await send((await approve(invoiceId, 1)).id).expect(200);
    expect(await timeline(customerId)).toHaveLength(1);
    expect(await timeline(customerId, sales)).toEqual([]);
  });

  it('shows a sent notice in the customer timeline, not an approved one', async () => {
    const { customerId, invoiceId } = await dunnable();
    const notice = await approve(invoiceId, 1);
    expect(await timeline(customerId)).toEqual([]);

    await send(notice.id).expect(200);

    expect(await timeline(customerId)).toMatchObject([
      {
        type: 'dunning_notice',
        title: notice.noticeNumber,
        summary: { status: 'SENT', level: 1, channel: 'POST' },
      },
    ]);
    await setDunning(false);
    expect(await timeline(customerId)).toEqual([]);
    await setDunning(true);
  });

  it('refuses in the database to stamp a notice cancelled before sending', async () => {
    const { invoiceId } = await dunnable();
    const notice = await approve(invoiceId, 1);
    const update = (data: { sent_channel?: 'POST'; cancel_reason?: string }) =>
      prisma.dunningNotice.update({ where: { id: notice.id }, data });
    await expect(update({ cancel_reason: 'early' })).rejects.toThrow(
      /immutable/i,
    );
    await cancel(notice.id).expect(200);
    await expect(update({ sent_channel: 'POST' })).rejects.toThrow(
      /immutable/i,
    );
  });

  it('refuses in the database to change a send or cancel stamp', async () => {
    const { invoiceId } = await dunnable();
    const notice = await approve(invoiceId, 1);
    await send(notice.id).expect(200);
    const update = (data: { sent_at?: Date | null; cancel_reason?: string }) =>
      prisma.dunningNotice.update({ where: { id: notice.id }, data });
    await expect(update({ sent_at: null })).rejects.toThrow(/immutable/i);
    await cancel(notice.id).expect(200);
    await expect(update({ cancel_reason: 'other' })).rejects.toThrow(
      /immutable/i,
    );
  });
});
