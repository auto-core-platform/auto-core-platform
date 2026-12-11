import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { TyreStorageClock } from '../src/tyre-storage/tyre-storage.clock.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import { testTyreSetNumber } from './tyre-set-number-fixture.js';

describe('Tyre swap reminder (AUT-2100 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenantPrisma: PrismaService;
  let otherPrisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let token: string;
  let consentedSetId: string;
  let noConsentSetId: string;
  let otherSiteSetId: string;
  let foreignTenantSetId: string;
  let consentedCustomerId: string;
  const previousKey = process.env.SECRET_ENCRYPTION_KEY;

  const reminders = (ids: string[]) =>
    request(app.getHttpServer())
      .post('/api/tyre-sets/due-for-swap/reminders')
      .set('Authorization', `Bearer ${token}`)
      .send({ tyreSetIds: ids });

  async function createSet(
    prisma: PrismaService,
    tenant: string,
    customer: string,
    site: string,
    label: string,
  ) {
    const set = await prisma.tyreSet.create({
      data: {
        number: testTyreSetNumber(),
        tenant_id: tenant,
        customer_id: customer,
        site_id: site,
        label,
        season: 'WINTER',
        status: 'IN_STORAGE',
      },
    });
    return set.id;
  }

  beforeAll(async () => {
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'tyre-reminder');
    tenantId = tenant.tenantId;
    tenantPrisma = createTenantAwarePrisma(basePrisma, tenantId);
    token = createTestAuthToken(app.get(AuthService), tenant, {
      role: 'SALES',
    });
    const other = await createTestTenant(basePrisma, 'tyre-reminder-b');
    otherTenantId = other.tenantId;
    otherPrisma = createTenantAwarePrisma(basePrisma, otherTenantId);

    const site = await tenantPrisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId, code: 'MAIN' },
    });
    const legalEntity = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantId, is_active: true },
    });
    const branch = await tenantPrisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: legalEntity.id,
        code: 'BRANCH',
        name: 'Branch site',
        is_active: true,
      },
    });

    const consented = await tenantPrisma.customer.create({
      data: {
        tenant_id: tenantId,
        type: 'PRIVATE',
        first_name: 'Anna',
        last_name: 'Reminder',
        email: `anna-${tenantId}@example.test`,
      },
    });
    consentedCustomerId = consented.id;
    await tenantPrisma.customerConsent.create({
      data: {
        tenant_id: tenantId,
        controller_legal_entity_id: legalEntity.id,
        customer_id: consented.id,
        channel: 'EMAIL',
        purpose: 'SERVICE_REMINDER',
        status: 'GRANTED',
        basis: 'CONSENT',
        sequence: 1,
        occurred_at: new Date(),
        source: 'PROFILE',
        text_version: 'v1',
        text_snapshot: 'Erinnerungen zum Reifenwechsel per E-Mail',
      },
    });
    const noConsent = await tenantPrisma.customer.create({
      data: {
        tenant_id: tenantId,
        type: 'PRIVATE',
        first_name: 'Bernd',
        last_name: 'Ohne',
        email: `bernd-${tenantId}@example.test`,
      },
    });
    consentedSetId = await createSet(
      tenantPrisma,
      tenantId,
      consented.id,
      site.id,
      'Winter Anna',
    );
    noConsentSetId = await createSet(
      tenantPrisma,
      tenantId,
      noConsent.id,
      site.id,
      'Winter Bernd',
    );
    otherSiteSetId = await createSet(
      tenantPrisma,
      tenantId,
      consented.id,
      branch.id,
      'Winter Branch',
    );
    const foreignSite = await otherPrisma.site.findFirstOrThrow({
      where: { tenant_id: otherTenantId },
    });
    const foreignCustomer = await otherPrisma.customer.create({
      data: {
        tenant_id: otherTenantId,
        type: 'PRIVATE',
        first_name: 'Fremd',
        last_name: 'Kunde',
        email: `fremd-${otherTenantId}@example.test`,
      },
    });
    foreignTenantSetId = await createSet(
      otherPrisma,
      otherTenantId,
      foreignCustomer.id,
      foreignSite.id,
      'Winter Fremd',
    );
    app.get(TyreStorageClock).setOverride(new Date());
  });

  afterAll(async () => {
    app.get(TyreStorageClock).setOverride(null);
    if (previousKey === undefined) delete process.env.SECRET_ENCRYPTION_KEY;
    else process.env.SECRET_ENCRYPTION_KEY = previousKey;
    await cleanupTestTenantGraph(basePrisma, otherTenantId);
    await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app);
  });

  it('previews without writing, and skips customers without consent and sets of another site or tenant', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/tyre-sets/due-for-swap/reminders/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({
        tyreSetIds: [
          consentedSetId,
          noConsentSetId,
          otherSiteSetId,
          foreignTenantSetId,
        ],
      })
      .expect(200);

    expect(res.body.sendableIds).toEqual([consentedSetId]);
    expect(res.body.skipped).toEqual(
      expect.arrayContaining([
        { tyreSetId: noConsentSetId, reason: 'NO_CONSENT' },
        { tyreSetId: otherSiteSetId, reason: 'NOT_AVAILABLE' },
        { tyreSetId: foreignTenantSetId, reason: 'NOT_AVAILABLE' },
      ]),
    );
    expect(
      await tenantPrisma.notificationOutbox.count({
        where: { tenant_id: tenantId, event_type: 'TYRE_SWAP_REMINDER' },
      }),
    ).toBe(0);
  });

  it('writes one tenant-scoped outbox row, stamps only the sent set and mails once per day', async () => {
    const res = await reminders([
      consentedSetId,
      noConsentSetId,
      foreignTenantSetId,
    ]).expect(200);

    expect(res.body.sentIds).toEqual([consentedSetId]);
    expect(res.body.skipped).toEqual(
      expect.arrayContaining([
        { tyreSetId: noConsentSetId, reason: 'NO_CONSENT' },
        { tyreSetId: foreignTenantSetId, reason: 'NOT_AVAILABLE' },
      ]),
    );

    const rows = await tenantPrisma.notificationOutbox.findMany({
      where: { event_type: 'TYRE_SWAP_REMINDER', tenant_id: tenantId },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      tenant_id: tenantId,
      channel: 'EMAIL',
      recipient_kind: 'CUSTOMER',
      source_entity_type: 'TyreSet',
      source_entity_id: consentedSetId,
      recipient_email: `anna-${tenantId}@example.test`,
    });
    expect(rows[0].body).toContain('/api/public/consent-unsubscribe/');
    expect(
      await otherPrisma.notificationOutbox.count({
        where: { tenant_id: otherTenantId },
      }),
    ).toBe(0);

    const stamped = await tenantPrisma.tyreSet.findMany({
      where: {
        id: { in: [consentedSetId, noConsentSetId] },
      },
      select: { id: true, swap_reminded_at: true },
    });
    const stampOf = (id: string) =>
      stamped.find((row) => row.id === id)?.swap_reminded_at;
    expect(stampOf(consentedSetId)).not.toBeNull();
    expect(stampOf(noConsentSetId)).toBeNull();
    const foreign = await otherPrisma.tyreSet.findFirstOrThrow({
      where: { id: foreignTenantSetId },
      select: { swap_reminded_at: true },
    });
    expect(foreign.swap_reminded_at).toBeNull();

    await reminders([consentedSetId]).expect(200);
    expect(
      await tenantPrisma.notificationOutbox.count({
        where: { tenant_id: tenantId, event_type: 'TYRE_SWAP_REMINDER' },
      }),
    ).toBe(1);
  });

  it('lists the reminder in the communication history of the customer', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/customers/${consentedCustomerId}/activity?types=email`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const mail = res.body.data.find(
      (item: { type: string; summary: { subject?: string } }) =>
        item.type === 'email' &&
        item.summary.subject?.startsWith('Erinnerung: Reifenwechsel'),
    );
    expect(mail).toMatchObject({
      type: 'email',
      summary: { status: 'PENDING', channel: 'EMAIL' },
    });
  });
});
