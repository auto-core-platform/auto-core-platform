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

  it('WHEN the e-mail address changed without an answer THEN no reminder goes to the new one (AUT-4700)', async () => {
    const email = `before-${tenantId}@example.test`;
    const customer = await tenantPrisma.customer.create({
      data: {
        tenant_id: tenantId,
        type: 'PRIVATE',
        first_name: 'Carla',
        last_name: 'Wechsel',
        email,
      },
    });
    const site = await tenantPrisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId, code: 'MAIN' },
    });
    const setId = await createSet(
      tenantPrisma,
      tenantId,
      customer.id,
      site.id,
      'Winter Carla',
    );
    await request(app.getHttpServer())
      .post(`/api/customers/${customer.id}/communication-events`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        controller_legal_entity_id: site.legal_entity_id,
        channel: 'EMAIL',
        purpose: 'SERVICE_REMINDER',
        status: 'GRANTED',
        basis: 'CONSENT',
        source: 'PROFILE',
        expected_revision: 0,
        idempotency_key: `aut4700-${customer.id}`,
        text_version: 'v1',
        text_snapshot: 'Erinnerungen zum Reifenwechsel per E-Mail',
      })
      .expect(201);
    const preview = async () => {
      const res = await request(app.getHttpServer())
        .post('/api/tyre-sets/due-for-swap/reminders/preview')
        .set('Authorization', `Bearer ${token}`)
        .send({ tyreSetIds: [setId] })
        .expect(200);
      return res.body.sendableIds as string[];
    };
    const setEmail = (value: string) =>
      tenantPrisma.customer.update({
        where: { id: customer.id, tenant_id: tenantId },
        data: { email: value },
      });

    expect(await preview()).toEqual([setId]);
    await setEmail(`after-${tenantId}@example.test`);
    expect(await preview()).toEqual([]);
    await setEmail(email);
    expect(await preview()).toEqual([setId]);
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

    const again = await reminders([consentedSetId]).expect(200);
    expect(again.body).toMatchObject({
      sentIds: [],
      sentCount: 0,
      skipped: [{ tyreSetId: consentedSetId, reason: 'RECENTLY_REMINDED' }],
    });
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

  it('WHEN two customers share an address THEN each mail holds only that customer’s data (AUT-4311)', async () => {
    const site = await tenantPrisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId, code: 'MAIN' },
    });
    const legalEntity = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantId, is_active: true },
    });
    const email = `familie-${tenantId}@example.test`;
    const holder = async (first_name: string) => {
      const customer = await tenantPrisma.customer.create({
        data: {
          tenant_id: tenantId,
          type: 'PRIVATE',
          first_name,
          last_name: 'Gemeinsam',
          email,
        },
      });
      await tenantPrisma.customerConsent.create({
        data: {
          tenant_id: tenantId,
          controller_legal_entity_id: legalEntity.id,
          customer_id: customer.id,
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
      return createSet(
        tenantPrisma,
        tenantId,
        customer.id,
        site.id,
        `Satz ${first_name}`,
      );
    };
    const annaSet = await holder('Anton');
    const berndSet = await holder('Berta');

    await reminders([annaSet, berndSet]).expect(200);

    const mails = await tenantPrisma.notificationOutbox.findMany({
      where: { tenant_id: tenantId, recipient_email: email },
    });
    expect(mails).toHaveLength(2);
    for (const [own, other] of [
      ['Anton', 'Berta'],
      ['Berta', 'Anton'],
    ]) {
      const mail = mails.find((row) => row.body?.includes(`Satz ${own}`));
      expect(mail?.body).toContain(own);
      expect(mail?.body).not.toContain(other);
    }
  });

  it('mails one customer once for two sets and skips booked and blocked customers (AUT-4170)', async () => {
    const site = await tenantPrisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId, code: 'MAIN' },
    });
    const legalEntity = await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantId, is_active: true },
    });
    const consentedCustomer = async (
      name: string,
      blockLevel: 'NONE' | 'ALL' = 'NONE',
    ) => {
      const customer = await tenantPrisma.customer.create({
        data: {
          tenant_id: tenantId,
          type: 'PRIVATE',
          first_name: name,
          last_name: 'Pilot',
          email: `${name.toLowerCase()}-${tenantId}@example.test`,
          block_level: blockLevel,
        },
      });
      await tenantPrisma.customerConsent.create({
        data: {
          tenant_id: tenantId,
          controller_legal_entity_id: legalEntity.id,
          customer_id: customer.id,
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
      return customer.id;
    };
    const set = (customerId: string, label: string) =>
      createSet(tenantPrisma, tenantId, customerId, site.id, label);

    const twoSets = await consentedCustomer('Zwei');
    const first = await set(twoSets, 'Winter Zwei');
    const second = await set(twoSets, 'Sommer Zwei');
    const blocked = await set(
      await consentedCustomer('Gesperrt', 'ALL'),
      'Winter Gesperrt',
    );
    const bookedCustomer = await consentedCustomer('Termin');
    const vehicle = await tenantPrisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: bookedCustomer,
        make: 'VW',
        model: 'Golf',
        year: 2020,
        plate: 'W-4170A',
        inventory_role: 'CUSTOMER',
      },
    });
    const booked = await set(bookedCustomer, 'Winter Termin');
    await tenantPrisma.tyreSet.update({
      where: { id: booked },
      data: { vehicle_id: vehicle.id },
    });
    const appointmentAt = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    await tenantPrisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: site.id,
        vehicle_id: vehicle.id,
        order_number: 'WO-4170-1',
        status: 'SCHEDULED',
        odometer: 100,
        fuel_level: 50,
        scheduled_start_at: appointmentAt,
      },
    });
    const ids = [first, second, blocked, booked];
    const skipped = [
      { tyreSetId: blocked, reason: 'CUSTOMER_BLOCKED' },
      {
        tyreSetId: booked,
        reason: 'HAS_APPOINTMENT',
        date: appointmentAt.toISOString(),
      },
    ];

    const preview = await request(app.getHttpServer())
      .post('/api/tyre-sets/due-for-swap/reminders/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ tyreSetIds: ids })
      .expect(200);
    expect(preview.body).toMatchObject({
      sendableIds: [first, second],
      mailCount: 1,
      skipped,
    });

    const sent = await reminders(ids).expect(200);
    expect(sent.body).toEqual({
      sentIds: [first, second],
      sentCount: 1,
      skipped,
    });
    const rows = await tenantPrisma.notificationOutbox.findMany({
      where: {
        tenant_id: tenantId,
        recipient_email: `zwei-${tenantId}@example.test`,
      },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].subject).toBe('Erinnerung: Reifenwechsel für 2 Reifensätze');
    expect(rows[0].body).toContain('- Winter Zwei\n- Sommer Zwei');
    const stamped = await tenantPrisma.tyreSet.findMany({
      where: { tenant_id: tenantId, id: { in: ids } },
      select: { id: true, swap_reminded_at: true },
    });
    expect(
      stamped.filter((row) => row.swap_reminded_at).map((row) => row.id),
    ).toEqual(expect.arrayContaining([first, second]));
    expect(stamped.filter((row) => row.swap_reminded_at)).toHaveLength(2);
  });
});
