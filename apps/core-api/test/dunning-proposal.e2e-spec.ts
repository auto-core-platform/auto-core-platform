import type { INestApplication } from '@nestjs/common';
import {
  ImportEntityType,
  LegacyDocumentOrigin,
  LegacyDocumentType,
  MigrationRunStatus,
  PaymentMethod,
  PaymentStatus,
  Prisma,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { findOrCreateWalkInCustomer } from '../src/customer/walk-in-customer.js';
import {
  computeInvoiceBalance,
  invoiceBalanceSelect,
} from '../src/finance/receivables/invoice-balance.js';
import {
  addDays,
  viennaToday,
} from '../src/finance/receivables/receivables-bucket.js';
import { customerIdsWithOverdueInvoice } from '../src/finance/receivables/receivables-items.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { bankFixture } from './support/bank-reconciliation-fixture.js';
import {
  createMemberBearer,
  resolveTestMainSiteId,
  createSiteMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

type Position = {
  invoiceId: string;
  level: number;
  fee: string;
  outstanding: string;
};
type Notice = {
  customerId: string;
  level: number;
  feeTotal: string;
  feeWithheldCount: number;
  outstandingTotal: string;
  hasCredit: boolean;
  positions: Position[];
};
type Proposal = {
  referenceDay: string;
  notices: Notice[];
  paymentTermMissing: Array<{ invoiceId: string }>;
};

describe('Dunning proposal (e2e)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let fixture: Awaited<ReturnType<typeof bankFixture>>;
  let tenantId: string;
  let testTenant: Awaited<ReturnType<typeof createTestTenant>>;
  let admin: string;
  let accounting: string;
  let sales: string;
  let otherAdmin: string;
  let otherFixture: Awaited<ReturnType<typeof bankFixture>>;
  let companyId: string;
  let privateId: string;
  let today: string;
  const seq = { n: 0 };

  const setDunning = (client: PrismaService, id: string, enabled: boolean) =>
    client.financeSettings.update({
      where: { tenant_id: id },
      data: { dunning_enabled: enabled },
    });

  /** Open invoice due `overdue` days before today, issued 14 days before its due day. */
  const invoice = async (over: {
    overdue: number;
    customerId?: string;
    gross?: number;
    fx?: typeof fixture;
    client?: PrismaService;
  }) => {
    seq.n += 1;
    const fx = over.fx ?? fixture;
    const created = await fx.invoice(`RE-DUN-${seq.n}`, over.gross ?? 100);
    const due = addDays(today, -over.overdue);
    return (over.client ?? prisma).invoice.update({
      where: { id: created.id },
      data: {
        customer_id: over.customerId ?? privateId,
        due_date: new Date(`${due}T12:00:00.000Z`),
        date_day: new Date(`${addDays(due, -14)}T00:00:00.000Z`),
      },
    });
  };

  const pay = (invoiceId: string, status: PaymentStatus, amount = 50) =>
    prisma.payment.create({
      data: {
        ...fixture.ownership,
        site_id: fixture.site.id,
        invoice_id: invoiceId,
        status,
        method: PaymentMethod.CASH,
        amount,
        currency: 'EUR',
        idempotency_key: `dun:${randomUUID()}`,
        request_hash: 'dun-hash',
      },
    });

  const propose = (query: Record<string, unknown> = {}, auth = admin) =>
    request(app.getHttpServer())
      .get('/api/finance/dunning/proposal')
      .query({ legalEntityId: fixture.ownership.legal_entity_id, ...query })
      .set('Authorization', auth);

  const body = async (query: Record<string, unknown> = {}) =>
    (await propose(query).expect(200)).body as Proposal;

  const positionOf = (proposal: Proposal, invoiceId: string) =>
    proposal.notices
      .flatMap((notice) => notice.positions)
      .find((position) => position.invoiceId === invoiceId);

  const counts = async () => ({
    invoices: await prisma.invoice.count({ where: { tenant_id: tenantId } }),
    payments: await prisma.payment.count({ where: { tenant_id: tenantId } }),
    audits: await prisma.auditLog.count({ where: { tenant_id: tenantId } }),
    states: await prisma.invoiceDunningState.count({
      where: { tenant_id: tenantId },
    }),
    levels: await prisma.dunningLevel.count({ where: { tenant_id: tenantId } }),
  });

  beforeAll(async () => {
    app = await createE2eApp();
    base = app.get(PrismaService);
    const tenant = await createTestTenant(base, 'dunning-proposal');
    testTenant = tenant;
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(base, tenantId);
    fixture = await bankFixture(prisma, tenantId);
    privateId = (
      await prisma.customer.findFirstOrThrow({ where: { tenant_id: tenantId } })
    ).id;
    companyId = (
      await prisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'Firma',
          last_name: 'Kunde',
          company_name: 'Firma GmbH',
          type: 'COMPANY',
        },
      })
    ).id;
    admin = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
    accounting = await createSiteMemberBearer(
      base,
      app.get(AuthService),
      tenant,
      'ACCOUNTING',
      await resolveTestMainSiteId(base, tenant.tenantId),
    );
    sales = await createMemberBearer(
      base,
      app.get(AuthService),
      tenant,
      'SALES',
    );
    const other = await createTestTenant(base, 'dunning-proposal-other');
    const otherPrisma = createTenantAwarePrisma(base, other.tenantId);
    otherFixture = await bankFixture(otherPrisma, other.tenantId);
    otherAdmin = `Bearer ${createTestAuthToken(app.get(AuthService), other)}`;
    today = viennaToday();
    await fixture.enable(false);
    await otherFixture.enable(false);
    await setDunning(prisma, tenantId, true);
    await setDunning(otherPrisma, other.tenantId, true);
  });

  afterAll(async () => teardownTestApp(app, base));

  it('answers 404 when the flag is off and 200 when it is on', async () => {
    await setDunning(prisma, tenantId, false);
    await propose().expect(404);
    await setDunning(prisma, tenantId, true);
    await propose().expect(200);
  });

  it('allows Owner/Admin/Accounting (403 for SALES, 404 for unknown entity)', async () => {
    await propose({}, accounting).expect(200);
    await propose({}, sales).expect(403);
    await propose({ legalEntityId: randomUUID() }).expect(404);
    await propose({ legalEntityId: 'nope' }).expect(400);
  });

  it('does not show another tenant its invoices', async () => {
    const otherClient = createTenantAwarePrisma(
      base,
      otherFixture.ownership.tenant_id,
    );
    const customer = await otherClient.customer.findFirstOrThrow({
      where: { tenant_id: otherFixture.ownership.tenant_id },
    });
    const foreign = await invoice({
      overdue: 60,
      fx: otherFixture,
      client: otherClient,
      customerId: customer.id,
    });
    expect(positionOf(await body(), foreign.id)).toBeUndefined();
    const theirs = (
      await propose(
        { legalEntityId: otherFixture.ownership.legal_entity_id },
        otherAdmin,
      ).expect(200)
    ).body as Proposal;
    expect(positionOf(theirs, foreign.id)).toBeDefined();
    await propose(
      { legalEntityId: otherFixture.ownership.legal_entity_id },
      admin,
    ).expect(404);
  });

  it('is read-only: no invoice, payment, audit, dunning-state or level change', async () => {
    const open = await invoice({ overdue: 40 });
    await request(app.getHttpServer())
      .get('/api/finance/dunning/settings')
      .set('Authorization', admin)
      .expect(200);
    const before = await counts();
    const updatedAt = (
      await prisma.invoice.findFirstOrThrow({ where: { id: open.id } })
    ).updatedAt;
    const proposal = await body();
    expect(positionOf(proposal, open.id)).toBeDefined();
    expect(await counts()).toEqual(before);
    expect(
      (await prisma.invoice.findFirstOrThrow({ where: { id: open.id } }))
        .updatedAt,
    ).toEqual(updatedAt);
  });

  it('proposes the outstanding of the shared balance function; fees never change it', async () => {
    const open = await invoice({
      overdue: 30,
      customerId: companyId,
      gross: 200,
    });
    await pay(open.id, PaymentStatus.SETTLED, 50);
    const balanceOf = async () =>
      computeInvoiceBalance(
        await prisma.invoice.findFirstOrThrow({
          where: { id: open.id },
          select: invoiceBalanceSelect(tenantId),
        }),
      ).outstanding.toFixed(2);
    const before = await balanceOf();
    const position = positionOf(await body(), open.id)!;
    expect(position.fee).toBe('40.00');
    expect(position.outstanding).toBe(before);
    expect(before).toBe('150.00');
    expect(await balanceOf()).toBe(before);
  });

  it('never proposes blocked invoices or customers', async () => {
    const blockedInvoice = await invoice({ overdue: 50 });
    await prisma.invoiceDunningState.create({
      data: {
        tenant_id: tenantId,
        invoice_id: blockedInvoice.id,
        blocked: true,
        block_reason: 'COMPLAINT',
      },
    });
    const blockedCustomer = await prisma.customer.create({
      data: { tenant_id: tenantId, first_name: 'Gesperrt', last_name: 'Kunde' },
    });
    await prisma.customerDunningBlock.create({
      data: {
        tenant_id: tenantId,
        customer_id: blockedCustomer.id,
        reason: 'OTHER',
      },
    });
    const viaCustomer = await invoice({
      overdue: 50,
      customerId: blockedCustomer.id,
    });
    const proposal = await body();
    expect(positionOf(proposal, blockedInvoice.id)).toBeUndefined();
    expect(positionOf(proposal, viaCustomer.id)).toBeUndefined();
  });

  it('never proposes or flags an overdue counter sale of the walk-in customer (AUT-3368)', async () => {
    const walkIn = await findOrCreateWalkInCustomer(prisma, tenantId);
    const sale = await invoice({ overdue: 50, customerId: walkIn.id });

    expect(positionOf(await body(), sale.id)).toBeUndefined();
    expect(
      await customerIdsWithOverdueInvoice(prisma, tenantId, [walkIn.id], today),
    ).toEqual([]);
  });

  it('never proposes a legacy open item', async () => {
    const job = await prisma.importJob.create({
      data: {
        tenant_id: tenantId,
        entity_type: ImportEntityType.LEGACY_INVOICE,
        source_system: 'legacy-dms',
        file_name: 'synthetic.csv',
        file_sha256: 'c'.repeat(64),
        mapping_json: {},
        options_json: {},
        totals_json: {},
      },
    });
    const run = await prisma.migrationRun.create({
      data: {
        tenant_id: tenantId,
        source_system: 'legacy-dms',
        legal_entity_id: fixture.ownership.legal_entity_id,
        name: 'dunning-proposal-run',
        cutover_date: new Date(addDays(today, -400)),
        status: MigrationRunStatus.DRAFT,
        manifest_json: { rows: 0 },
        manifest_sha256: 'b'.repeat(64),
      },
    });
    const legacy = await prisma.legacyDocument.create({
      data: {
        tenant_id: tenantId,
        import_job_id: job.id,
        migration_run_id: run.id,
        source_system: 'legacy-dms',
        external_id: `ext-${randomUUID()}`,
        doc_type: LegacyDocumentType.OPEN_ITEM,
        origin: LegacyDocumentOrigin.PRIOR_SYSTEM,
        doc_no: 'OP-LEGACY-1',
        doc_date: new Date(addDays(today, -300)),
        customer_id: privateId,
        legal_entity_id: fixture.ownership.legal_entity_id,
        currency: 'EUR',
        net_total: new Prisma.Decimal('100.00'),
        vat_total: new Prisma.Decimal('20.00'),
        gross_total: new Prisma.Decimal('120.00'),
        remaining_amount: new Prisma.Decimal('120.00'),
        due_date: new Date(addDays(today, -270)),
        payload_json: { synthetic: true },
        payload_sha256: 'a'.repeat(64),
        retain_until: new Date(addDays(today, 3000)),
      },
    });
    const proposal = await body();
    const ids = proposal.notices.flatMap((n) =>
      n.positions.map((p) => p.invoiceId),
    );
    expect(ids).not.toContain(legacy.id);
    expect(JSON.stringify(proposal)).not.toContain('OP-LEGACY-1');
  });

  it('does not propose invoices with a PENDING/UNKNOWN payment or an open bank follow-up', async () => {
    const pending = await invoice({ overdue: 50 });
    await pay(pending.id, PaymentStatus.PENDING);
    const unknown = await invoice({ overdue: 50 });
    await pay(unknown.id, PaymentStatus.UNKNOWN);
    const followUp = await invoice({ overdue: 50 });
    const transfer = await fixture.transfer('follow-up', 50);
    await prisma.bankTransaction.update({
      where: { id: transfer.id },
      data: { status: 'MATCHED', has_open_remainder: true },
    });
    await prisma.payment.create({
      data: {
        ...fixture.ownership,
        site_id: fixture.site.id,
        invoice_id: followUp.id,
        status: PaymentStatus.SETTLED,
        method: PaymentMethod.BANK_TRANSFER,
        amount: 50,
        currency: 'EUR',
        idempotency_key: `dun:${randomUUID()}`,
        request_hash: 'dun-hash',
        bank_transaction_id: transfer.id,
      },
    });
    const proposal = await body();
    for (const hidden of [pending, unknown, followUp]) {
      expect(positionOf(proposal, hidden.id)).toBeUndefined();
    }
  });

  it('proposes level-0 reminders without a fee', async () => {
    const reminder = await invoice({ overdue: 8, customerId: companyId });
    const position = positionOf(await body(), reminder.id)!;
    expect(position).toMatchObject({ level: 0, fee: '0.00' });
  });

  it('proposes the 40 EUR flat fee once per invoice across level 1 and 2', async () => {
    const dun = await invoice({ overdue: 22, customerId: companyId });
    expect(positionOf(await body(), dun.id)).toMatchObject({
      level: 1,
      fee: '40.00',
    });
    await prisma.invoiceDunningState.create({
      data: { tenant_id: tenantId, invoice_id: dun.id, current_level: 1 },
    });
    const later = await prisma.invoice.update({
      where: { id: dun.id },
      data: {
        due_date: new Date(`${addDays(today, -36)}T12:00:00.000Z`),
        date_day: new Date(`${addDays(today, -50)}T00:00:00.000Z`),
      },
    });
    expect(positionOf(await body(), later.id)).toMatchObject({
      level: 2,
      fee: '0.00',
    });
  });

  it('leaves out the flat fee of a German company until day 31 and says so (AUT-4872)', async () => {
    const where = { id: fixture.ownership.legal_entity_id };
    const early = await invoice({ overdue: 25, customerId: companyId });
    const late = await invoice({ overdue: 31, customerId: companyId });
    const both = async () => {
      const proposal = await body();
      const notice = proposal.notices.find((n) => n.customerId === companyId)!;
      return {
        fees: [early, late].map((row) => positionOf(proposal, row.id)!.fee),
        withheld: notice.feeWithheldCount > 0,
      };
    };
    expect(await both()).toEqual({ fees: ['40.00', '40.00'], withheld: false });
    await prisma.legalEntity.update({ where, data: { country_iso: 'DE' } });
    try {
      expect(await both()).toEqual({ fees: ['0.00', '40.00'], withheld: true });
    } finally {
      await prisma.legalEntity.update({ where, data: { country_iso: 'AT' } });
    }
  });

  it('proposes only 0 EUR or postage to a private customer without AGB confirmation', async () => {
    await prisma.dunningLevel.update({
      where: { tenant_id_level: { tenant_id: tenantId, level: 1 } },
      data: {
        fee_amount_private: 5,
        postage_amount_private: 2,
        consumer_fee_agb_confirmed: false,
      },
    });
    const customer = await prisma.customer.create({
      data: { tenant_id: tenantId, first_name: 'Privat', last_name: 'Kunde' },
    });
    await invoice({ overdue: 22, customerId: customer.id });
    const notice = (await body()).notices.find(
      (entry) => entry.customerId === customer.id,
    )!;
    expect(notice.feeTotal).toBe('2.00');
    await prisma.dunningLevel.update({
      where: { tenant_id_level: { tenant_id: tenantId, level: 1 } },
      data: { consumer_fee_agb_confirmed: true },
    });
    expect(
      (await body()).notices.find((entry) => entry.customerId === customer.id)!
        .feeTotal,
    ).toBe('7.00');
  });

  it('lists an invoice without a valid due date as payment term missing', async () => {
    const broken = await invoice({ overdue: 40 });
    await prisma.invoice.update({
      where: { id: broken.id },
      data: { date_day: new Date(`${addDays(today, -10)}T00:00:00.000Z`) },
    });
    const proposal = await body();
    expect(positionOf(proposal, broken.id)).toBeUndefined();
    expect(proposal.paymentTermMissing.map((e) => e.invoiceId)).toContain(
      broken.id,
    );
  });

  it('groups per customer, hints an overpayment and honours deselection', async () => {
    const customer = await prisma.customer.create({
      data: { tenant_id: tenantId, first_name: 'Gruppe', last_name: 'Kunde' },
    });
    const low = await invoice({ overdue: 8, customerId: customer.id });
    const high = await invoice({ overdue: 40, customerId: customer.id });
    await prisma.invoiceDunningState.create({
      data: { tenant_id: tenantId, invoice_id: high.id, current_level: 1 },
    });
    const overpaid = await invoice({ overdue: 0, customerId: customer.id });
    await pay(overpaid.id, PaymentStatus.SETTLED, 150);

    const notice = (await body()).notices.find(
      (entry) => entry.customerId === customer.id,
    )!;
    expect(notice.level).toBe(2);
    expect(notice.hasCredit).toBe(true);
    expect(notice.positions.map((p) => p.level).sort()).toEqual([0, 2]);

    const without = (await body({ excludeInvoiceIds: high.id })).notices.find(
      (entry) => entry.customerId === customer.id,
    )!;
    expect(without.level).toBe(0);
    expect(without.positions.map((p) => p.invoiceId)).toEqual([low.id]);

    const none = await body({
      excludeCustomerIds: `${customer.id},${companyId}`,
    });
    expect(
      none.notices.find((entry) => entry.customerId === customer.id),
    ).toBeUndefined();
  });

  it('returns an empty proposal when nothing is due', async () => {
    const proposal = await body({
      excludeCustomerIds: [privateId, companyId].join(','),
    });
    expect(proposal.referenceDay).toBe(today);
    expect(
      proposal.notices.filter((entry) =>
        [privateId, companyId].includes(entry.customerId),
      ),
    ).toEqual([]);
  });

  it('limits the proposal to the caller sites, like the open items', async () => {
    const otherSite = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: fixture.ownership.legal_entity_id,
        code: 'GRAZ',
        name: 'Graz',
      },
    });
    const viennaAdmin = await createSiteMemberBearer(
      base,
      app.get(AuthService),
      testTenant,
      'ADMIN',
      fixture.site.id,
    );
    const customer = await prisma.customer.create({
      data: { tenant_id: tenantId, first_name: 'Zwei', last_name: 'Orte' },
    });
    const here = await invoice({ overdue: 40, customerId: customer.id });
    const there = await invoice({ overdue: 40, customerId: customer.id });
    // Overpaid at the other site: the credit hint must not reveal it either.
    const overpaidThere = await invoice({
      overdue: 0,
      customerId: customer.id,
    });
    await pay(overpaidThere.id, PaymentStatus.SETTLED, 150);
    await prisma.invoice.updateMany({
      where: { tenant_id: tenantId, id: { in: [there.id, overpaidThere.id] } },
      data: { site_id: otherSite.id },
    });

    const proposal = (await propose({}, viennaAdmin).expect(200))
      .body as Proposal;
    const openItems = (
      await request(app.getHttpServer())
        .get('/api/finance/receivables')
        .query({ customerId: customer.id })
        .set('Authorization', viennaAdmin)
        .expect(200)
    ).body as { data: Array<{ id: string }> };

    const notice = proposal.notices.find(
      (entry) => entry.customerId === customer.id,
    )!;
    expect(notice.positions.map((p) => p.invoiceId)).toEqual([here.id]);
    expect(openItems.data.map((item) => item.id)).toEqual([here.id]);
    expect(notice.hasCredit).toBe(false);

    await prisma.siteMembership.updateMany({
      where: { tenant_id: tenantId, site_id: fixture.site.id },
      data: { is_active: false },
    });
    // Without a site of the company the company itself is unknown to the caller.
    await propose({}, viennaAdmin).expect(404);
    await prisma.siteMembership.updateMany({
      where: { tenant_id: tenantId, site_id: fixture.site.id },
      data: { is_active: true },
    });
  });

  describe('due summary for the accounting dashboard', () => {
    type DueSummary = {
      noticeCount: number;
      invoiceCount: number;
      outstandingTotal: string;
    };
    const dueSummary = (auth: string) =>
      request(app.getHttpServer())
        .get('/api/finance/dunning/due-summary')
        .set('Authorization', auth);
    const read = async (auth: string) =>
      (await dueSummary(auth).expect(200)).body as DueSummary;

    it('answers 200 for ACCOUNTING, 403 for SALES and 404 when the flag is off', async () => {
      await dueSummary(accounting).expect(200);
      await dueSummary(sales).expect(403);
      await setDunning(prisma, tenantId, false);
      await dueSummary(accounting).expect(404);
      await setDunning(prisma, tenantId, true);
    });

    it('counts the due notices and sums their outstanding, only on the caller sites', async () => {
      const before = await read(accounting);
      await invoice({ overdue: 45, customerId: companyId, gross: 300 });
      const after = await read(accounting);
      expect(after.invoiceCount).toBe(before.invoiceCount + 1);
      expect(Number(after.outstandingTotal)).toBe(
        Number(before.outstandingTotal) + 300,
      );
      expect(after.noticeCount).toBeGreaterThan(0);

      const otherSite = await prisma.site.create({
        data: {
          tenant_id: tenantId,
          legal_entity_id: fixture.ownership.legal_entity_id,
          code: 'OTHER',
          name: 'Other site',
        },
      });
      const elsewhere = await invoice({ overdue: 45, gross: 500 });
      await prisma.invoice.update({
        where: { id: elsewhere.id },
        data: { site_id: otherSite.id },
      });
      expect(await read(accounting)).toEqual(after);
    });

    it('does not count another tenant', async () => {
      const before = await read(accounting);
      const otherClient = createTenantAwarePrisma(
        base,
        otherFixture.ownership.tenant_id,
      );
      await invoice({
        overdue: 45,
        fx: otherFixture,
        client: otherClient,
        customerId: (
          await otherClient.customer.findFirstOrThrow({
            where: { tenant_id: otherFixture.ownership.tenant_id },
          })
        ).id,
      });
      expect(await read(accounting)).toEqual(before);
    });
  });
});
