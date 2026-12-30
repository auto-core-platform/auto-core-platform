import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { MechanicMediaStorage } from '../src/mechanic/mechanic-media.storage.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { TyreStorageClock } from '../src/tyre-storage/tyre-storage.clock.js';
import {
  addDays,
  localDay,
  UNDO_WINDOW_MS,
} from '../src/tyre-storage/tyre-disposal.rules.js';
import { assertSetMatchesEventLedger } from '../src/tyre-storage/tyre-set-event.helpers.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const PDF = Buffer.from('%PDF-1.4\n%test\n');

describe('Tyre set disposal with customer consent (AUT-4168 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let siteId: string;
  let rackId: string;
  let customerId: string;
  let noEmailCustomerId: string;
  let sales: string;
  let secondSales: string;
  let admin: string;
  let tech: string;
  let foreign: string;
  const previousKey = process.env.SECRET_ENCRYPTION_KEY;

  const today = () => localDay(new Date(), 'Europe/Vienna');
  const clock = () => app.get(TyreStorageClock);
  const api = () => request(app.getHttpServer());

  const post = (path: string, bearer: string = sales) =>
    api().post(`/api/tyre-sets/${path}`).set('Authorization', bearer);

  const verbal = () => ({
    reason: 'Profil unter dem Minimum',
    consentType: 'VERBAL',
    consentDate: today(),
    consentTime: '10:30',
    personName: 'Anna Pilot',
    staffName: 'Sam Berater',
  });

  async function createSet(label: string, customer = customerId) {
    const res = await api()
      .post('/api/tyre-sets')
      .set('Authorization', sales)
      .send({
        customerId: customer,
        locationId: rackId,
        binLabel: 'A1',
        // The fixtures share a bin (AUT-4187).
        confirmOccupiedBin: true,
        label,
        season: 'WINTER',
      });
    expect(res.body).toMatchObject({ status: 'IN_STORAGE' });
    return res.body.id as string;
  }

  async function uploadDocument(setId: string, kind = 'CONSENT') {
    const res = await post(`${setId}/documents`)
      .field('kind', kind)
      .attach('file', PDF, 'consent.pdf')
      .expect(201);
    return res.body.id as string;
  }

  async function written(setId: string) {
    return {
      reason: 'Reifen beschädigt',
      consentType: 'WRITTEN',
      consentDate: today(),
      documentId: await uploadDocument(setId),
    };
  }

  async function disposeWritten(setId: string) {
    const body = await written(setId);
    await post(`${setId}/dispose`).send(body).expect(200);
  }

  const state = async (setId: string, bearer: string = sales) =>
    (
      await api()
        .get(`/api/tyre-sets/${setId}/disposal`)
        .set('Authorization', bearer)
        .expect(200)
    ).body;

  const statusOf = async (setId: string) =>
    (await prisma.tyreSet.findFirstOrThrow({ where: { id: setId } })).status;

  async function acceptConfirmation(setId: string) {
    await prisma.notificationOutbox.updateMany({
      where: {
        tenant_id: tenantId,
        event_type: 'TYRE_DISPOSAL_CONFIRMATION',
        source_entity_id: setId,
      },
      data: { status: 'ACCEPTED', accepted_at: new Date() },
    });
  }

  beforeAll(async () => {
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    app = await createE2eApp(
      (builder) =>
        builder.overrideProvider(MechanicMediaStorage).useValue({
          uploadTyreSetDocument: jest.fn(async (p: { objectId: string }) => ({
            storageBucket: 'test-bucket',
            storageKey: `documents/${p.objectId}`,
          })),
          generateSignedReadUrl: jest.fn(async () => 'https://signed.test/doc'),
          deleteObjectIfExists: jest.fn(),
        }),
      { productionErrorFilter: true },
    );
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'tyre-disposal');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    const auth = app.get(AuthService);
    sales = await createMemberBearer(basePrisma, auth, tenant, 'SALES');
    admin = await createMemberBearer(basePrisma, auth, tenant, 'ADMIN');
    tech = await createMemberBearer(basePrisma, auth, tenant, 'TECH');
    const other = await createTestTenant(basePrisma, 'tyre-disposal-b');
    otherTenantId = other.tenantId;
    foreign = await createMemberBearer(basePrisma, auth, other, 'ADMIN');
    const otherPrisma = createTenantAwarePrisma(basePrisma, otherTenantId);
    const otherSite = await otherPrisma.site.findFirstOrThrow({
      where: { tenant_id: otherTenantId },
    });
    for (const user of await basePrisma.user.findMany({
      where: { active_tenant_id: otherTenantId },
      select: { id: true },
    })) {
      await basePrisma.user.update({
        where: { id: user.id },
        data: { active_site_id: otherSite.id },
      });
      await otherPrisma.siteMembership.createMany({
        data: [
          {
            tenant_id: otherTenantId,
            site_id: otherSite.id,
            user_id: user.id,
          },
        ],
        skipDuplicates: true,
      });
    }
    const uid = `e2e-sales-colleague-${tenantId}`;
    const email = `colleague-${tenantId}@example.test`;
    const colleague = await basePrisma.user.create({
      data: { firebaseUid: uid, email, active_tenant_id: tenantId },
      select: { id: true },
    });
    await prisma.tenantMember.create({
      data: { tenant_id: tenantId, user_id: colleague.id, role: 'SALES' },
    });
    secondSales = `Bearer ${auth.createTestToken({
      sub: uid,
      email,
      tenantId,
      role: 'SALES',
    })}`;

    siteId = (
      await prisma.site.findFirstOrThrow({
        where: { tenant_id: tenantId, code: 'MAIN' },
      })
    ).id;
    for (const user of await basePrisma.user.findMany({
      where: { active_tenant_id: tenantId },
      select: { id: true },
    })) {
      await basePrisma.user.update({
        where: { id: user.id },
        data: { active_site_id: siteId },
      });
      await prisma.siteMembership.createMany({
        data: [{ tenant_id: tenantId, site_id: siteId, user_id: user.id }],
        skipDuplicates: true,
      });
    }
    rackId = (
      await prisma.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          code: 'RACK-D',
          name: 'Rack D',
          type: 'customer_storage',
        },
      })
    ).id;
    const person = { tenant_id: tenantId, type: 'PRIVATE' as const };
    customerId = (
      await prisma.customer.create({
        data: {
          ...person,
          first_name: 'Anna',
          last_name: 'Pilot',
          email: `anna-${tenantId}@example.test`,
          contact_email_ok: true,
        },
      })
    ).id;
    noEmailCustomerId = (
      await prisma.customer.create({
        data: { ...person, first_name: 'Bernd', last_name: 'Ohne' },
      })
    ).id;
  });

  afterEach(() => clock().setOverride(null));

  afterAll(async () => {
    if (previousKey === undefined) delete process.env.SECRET_ENCRYPTION_KEY;
    else process.env.SECRET_ENCRYPTION_KEY = previousKey;
    await cleanupTestTenantGraph(basePrisma, otherTenantId);
    await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app);
  });

  it('refuses a disposal without reason, consent date or consent type', async () => {
    const setId = await createSet('Ohne Angaben');
    const full = verbal();
    for (const body of [
      {},
      { ...full, reason: '   ' },
      { ...full, consentDate: undefined },
      { ...full, consentType: undefined },
      { ...full, personName: undefined },
      { ...full, consentTime: undefined },
      { ...full, staffName: undefined },
      { ...full, consentType: 'WRITTEN' },
    ]) {
      await post(`${setId}/dispose`).send(body).expect(400);
    }
    expect(await statusOf(setId)).toBe('IN_STORAGE');
    expect(
      await prisma.tyreSetDisposal.count({ where: { tyre_set_id: setId } }),
    ).toBe(0);
  });

  it('refuses written consent without a consent document of this set, and a future date', async () => {
    const setId = await createSet('Fremdes Dokument');
    const otherSet = await createSet('Anderer Satz');
    const foreignDocument = await uploadDocument(otherSet);
    const proof = await uploadDocument(setId, 'DISPOSER_PROOF');
    for (const documentId of [foreignDocument, proof]) {
      const body = { ...(await written(setId)), documentId };
      const res = await post(`${setId}/dispose`).send(body).expect(422);
      expect(res.body.code).toBe('TYRE_DISPOSAL_DOCUMENT_MISSING');
    }
    const future = await post(`${setId}/dispose`)
      .send({ ...verbal(), consentDate: addDays(today(), 1) })
      .expect(422);
    expect(future.body.code).toBe('TYRE_DISPOSAL_CONSENT_DATE_FUTURE');
    expect(await statusOf(setId)).toBe('IN_STORAGE');
  });

  it('disposes at once on written consent and stores reason, date, type and document', async () => {
    const setId = await createSet('Schriftlich');
    const body = await written(setId);
    const res = await post(`${setId}/dispose`).send(body).expect(200);
    expect(res.body.status).toBe('DISPOSED');
    expect(res.body.events[0]).toMatchObject({
      eventType: 'DISPOSED',
      note: 'Reifen beschädigt',
    });
    const { record, canRevert, documents } = await state(setId);
    expect(record).toMatchObject({
      state: 'DISPOSED',
      reason: 'Reifen beschädigt',
      consentType: 'WRITTEN',
      consentDate: body.consentDate,
    });
    expect(canRevert).toBe(true);
    expect(documents.map((d: { id: string }) => d.id)).toContain(
      body.documentId,
    );
    // The disposer's proof can still be filed on the disposed set.
    await uploadDocument(setId, 'DISPOSER_PROOF');
    expect((await state(setId)).documents).toHaveLength(2);
  });

  it('rejects a document that is no PDF or image', async () => {
    const setId = await createSet('Falsche Datei');
    const res = await post(`${setId}/documents`)
      .field('kind', 'CONSENT')
      .attach('file', Buffer.from('hello'), 'note.txt')
      .expect(400);
    expect(res.body.code).toBe('TYRE_DOCUMENT_INVALID');
    expect((await state(setId)).documents).toEqual([]);
  });

  it('marks a set for 14 days on verbal consent, sends the confirmation and disposes afterwards', async () => {
    const setId = await createSet('Mündlich');
    const res = await post(`${setId}/dispose`).send(verbal()).expect(200);
    expect(res.body.status).toBe('IN_STORAGE');
    // The page loads consent data only for sets that say they have some.
    expect(res.body.hasDisposalRecord).toBe(true);
    const mail = await prisma.notificationOutbox.findFirstOrThrow({
      where: {
        tenant_id: tenantId,
        event_type: 'TYRE_DISPOSAL_CONFIRMATION',
        source_entity_id: setId,
      },
    });
    expect(mail.body).toContain('Mündlich');
    const marked = await state(setId);
    expect(marked.record).toMatchObject({
      state: 'PENDING',
      personName: 'Anna Pilot',
      consentTime: '10:30',
      staffName: 'Sam Berater',
      earliestDisposalOn: addDays(today(), 14),
      confirmationSent: false,
    });
    expect(marked.canComplete).toBe(false);

    const early = await post(`${setId}/disposal/complete`).expect(422);
    expect(early.body.code).toBe('TYRE_DISPOSAL_WAITING');
    await post(`${setId}/dispose`).send(verbal()).expect(409);

    clock().setOverride(new Date(`${addDays(today(), 14)}T12:00:00.000Z`));
    const unsent = await post(`${setId}/disposal/complete`).expect(422);
    expect(unsent.body.code).toBe('TYRE_DISPOSAL_CONFIRMATION_NOT_SENT');
    await acceptConfirmation(setId);
    expect((await state(setId)).canComplete).toBe(true);
    const done = await post(`${setId}/disposal/complete`).expect(200);
    expect(done.body.status).toBe('DISPOSED');
  });

  it('lifts the mark on an objection and on handing the wheels back', async () => {
    const objected = await createSet('Widerspruch');
    await post(`${objected}/dispose`).send(verbal()).expect(200);
    await post(`${objected}/disposal/objection`).expect(200);
    expect((await state(objected)).record.state).toBe('OBJECTED');
    await post(`${objected}/disposal/objection`).expect(409);
    const complete = await post(`${objected}/disposal/complete`).expect(409);
    expect(complete.body.code).toBe('TYRE_DISPOSAL_NOT_PENDING');

    const returned = await createSet('Abgeholt');
    await post(`${returned}/dispose`).send(verbal()).expect(200);
    await post(`${returned}/check-out`).send({}).expect(200);
    expect((await state(returned)).record.state).toBe('CANCELLED');
  });

  it('lifts the mark when the set gets another owner', async () => {
    const setId = await createSet('Besitzerwechsel');
    await post(`${setId}/dispose`).send(verbal()).expect(200);
    await acceptConfirmation(setId);

    await api()
      .patch(`/api/tyre-sets/${setId}`)
      .set('Authorization', sales)
      .send({ customerId: noEmailCustomerId })
      .expect(200);

    expect((await state(setId)).record.state).toBe('CANCELLED');
    clock().setOverride(new Date(Date.now() + 15 * 24 * 60 * 60 * 1000));
    const complete = await post(`${setId}/disposal/complete`).expect(409);
    expect(complete.body.code).toBe('TYRE_DISPOSAL_NOT_PENDING');
    expect(await statusOf(setId)).toBe('IN_STORAGE');
  });

  it('does not start the waiting period when the customer cannot be reached', async () => {
    const setId = await createSet('Ohne Mail', noEmailCustomerId);
    const res = await post(`${setId}/dispose`).send(verbal()).expect(422);
    expect(res.body.code).toBe('TYRE_DISPOSAL_CONFIRMATION_UNREACHABLE');
    expect((await state(setId)).record).toBeNull();
  });

  it('refuses a set on the vehicle with its own code', async () => {
    const setId = await createSet('Am Auto');
    await post(`${setId}/check-out`).send({}).expect(200);
    const res = await post(`${setId}/dispose`).send(verbal()).expect(422);
    expect(res.body.code).toBe('TYRE_DISPOSE_ON_VEHICLE');
    expect(await statusOf(setId)).toBe('ON_VEHICLE');
  });

  it('lets the disposer undo directly, and later only the management', async () => {
    const setId = await createSet('Rückgängig');
    await disposeWritten(setId);
    const forbidden = await post(
      `${setId}/disposal/revert`,
      secondSales,
    ).expect(403);
    expect(forbidden.body.code).toBe('TYRE_DISPOSAL_REVERT_FORBIDDEN');

    const undone = await post(`${setId}/disposal/revert`).expect(200);
    expect(undone.body).toMatchObject({
      status: 'IN_STORAGE',
      locationId: rackId,
      binLabel: 'A1',
    });
    expect((await state(setId)).record.state).toBe('REVERTED');

    await disposeWritten(setId);
    clock().setOverride(new Date(Date.now() + UNDO_WINDOW_MS + 60_000));
    expect((await state(setId)).canRevert).toBe(false);
    await post(`${setId}/disposal/revert`).expect(403);
    expect((await state(setId, admin)).canRevert).toBe(true);
    await post(`${setId}/disposal/revert`, admin).expect(200);

    const set = await prisma.tyreSet.findFirstOrThrow({
      where: { id: setId },
      include: { events: true },
    });
    assertSetMatchesEventLedger(set, set.events);
  });

  it('answers 403 to technicians and 404 across tenants on every disposal route', async () => {
    const setId = await createSet('Rollen');
    // Built one at a time: supertest closes the server after each request.
    const routes = [
      (bearer: string) =>
        api()
          .get(`/api/tyre-sets/${setId}/disposal`)
          .set('Authorization', bearer),
      (bearer: string) => post(`${setId}/dispose`, bearer).send(verbal()),
      (bearer: string) => post(`${setId}/disposal/complete`, bearer),
      (bearer: string) => post(`${setId}/disposal/objection`, bearer),
      (bearer: string) => post(`${setId}/disposal/revert`, bearer),
      (bearer: string) =>
        post(`${setId}/documents`, bearer)
          .field('kind', 'CONSENT')
          .attach('file', PDF, 'consent.pdf'),
    ];
    for (const route of routes) await route(tech).expect(403);
    for (const route of routes) await route(foreign).expect(404);
    expect(await statusOf(setId)).toBe('IN_STORAGE');
  });
});
