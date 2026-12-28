import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  addIsoDays,
  viennaIsoDay,
} from '../src/vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { bootstrapE2eApp, createE2eTenant } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  seedTestEmployee,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

type Row = {
  id: string;
  follow_up: {
    outcome: string;
    note: string | null;
    actor_name: string | null;
    follow_up_on: string | null;
    created_at: string;
  } | null;
};

describe('Contact follow-up of recalls and campaigns (e2e, AUT-3676)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createE2eTenant>>;
  let other: Awaited<ReturnType<typeof createE2eTenant>>;
  let techToken: string;
  let seq = 0;
  const today = viennaIsoDay(new Date());

  beforeAll(async () => {
    ({ app, basePrisma } = await bootstrapE2eApp());
    tenant = await createE2eTenant(app, basePrisma, 'aut3676-follow-up-a');
    other = await createE2eTenant(app, basePrisma, 'aut3676-follow-up-b');
    const techUid = `e2e-tech-aut3676-${Date.now()}`;
    const user = await basePrisma.user.create({
      data: { firebaseUid: techUid, email: `${techUid}@test.local` },
    });
    await seedTestTenantMember(basePrisma, {
      tenantId: tenant.tenantId,
      userId: user.id,
      role: 'TECH',
    });
    techToken = app.get(AuthService).createTestToken({
      sub: techUid,
      email: user.email,
      tenantId: tenant.tenantId,
      role: 'TECH',
    });
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    await cleanupTestTenantGraph(basePrisma, other.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  async function newVehicle() {
    seq += 1;
    return tenant.prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'Synthetic',
        model: 'Car',
        year: 2020,
        vin: `AUT3676${String(seq).padStart(10, '0')}`,
      },
    });
  }

  async function newNotice(
    vehicleId: string,
    ref: string,
    type: 'RECALL' | 'CAMPAIGN' | 'WARNING' = 'RECALL',
  ) {
    const notice = await tenant.prisma.vehicleNotice.create({
      data: {
        tenant_id: tenant.tenantId,
        vehicle_id: vehicleId,
        type,
        title: `Synthetic ${ref}`,
        external_ref: ref,
      },
    });
    return notice.id;
  }

  const record = (body: object, bearer = tenant.authToken) =>
    request(app.getHttpServer())
      .post('/api/follow-ups/vehicle-notices')
      .set('Authorization', `Bearer ${bearer}`)
      .send(body);

  const history = (noticeId: string, bearer = tenant.authToken) =>
    request(app.getHttpServer())
      .get(`/api/follow-ups/vehicle-notices/${noticeId}`)
      .set('Authorization', `Bearer ${bearer}`);

  const openList = async (query = '') => {
    const response = await request(app.getHttpServer())
      .get(`/api/vehicle-notices/open?limit=100${query}`)
      .set('Authorization', `Bearer ${tenant.authToken}`)
      .expect(200);
    return response.body.data as Row[];
  };

  const ids = async (query: string) => (await openList(query)).map((r) => r.id);

  it('stores result, note and resubmission and shows who, when and what on the row', async () => {
    const vehicle = await newVehicle();
    const noticeId = await newNotice(vehicle.id, 'SYN-A');
    const day = addIsoDays(today, 3);

    await record({
      notice_ids: [noticeId],
      outcome: 'NO_ANSWER',
      note: 'Mailbox',
      follow_up_on: day,
    }).expect(201);

    const row = (await openList()).find((r) => r.id === noticeId);
    expect(row?.follow_up).toMatchObject({
      outcome: 'NO_ANSWER',
      note: 'Mailbox',
      follow_up_on: day,
    });
    expect(row?.follow_up?.actor_name).toBeTruthy();
    expect(row?.follow_up?.created_at).toBeTruthy();
    const entries = await history(noticeId).expect(200);
    expect(entries.body.data).toHaveLength(1);
  });

  it('names an actor without account name by the employee record, never by email (AUT-3895)', async () => {
    const uid = `e2e-unnamed-aut3895-${Date.now()}`;
    const user = await basePrisma.user.create({
      data: { firebaseUid: uid, email: `${uid}@test.local` },
    });
    await seedTestTenantMember(basePrisma, {
      tenantId: tenant.tenantId,
      userId: user.id,
      role: 'ADMIN',
    });
    await seedTestEmployee(tenant.prisma, {
      tenantId: tenant.tenantId,
      name: 'Anna Berger',
      role: 'MECHANIC',
      userId: user.id,
    });
    const bearer = app.get(AuthService).createTestToken({
      sub: uid,
      email: user.email,
      tenantId: tenant.tenantId,
      role: 'ADMIN',
    });
    const noticeId = await newNotice((await newVehicle()).id, 'SYN-NAME');

    await record(
      { notice_ids: [noticeId], outcome: 'NO_ANSWER' },
      bearer,
    ).expect(201);

    const entries = await history(noticeId).expect(200);
    expect(entries.body.data[0].actor_name).toBe('Anna Berger');
    const row = (await openList()).find((r) => r.id === noticeId);
    expect(row?.follow_up?.actor_name).toBe('Anna Berger');
  });

  it('records one call for several actions of a vehicle and keeps the history', async () => {
    const vehicle = await newVehicle();
    const first = await newNotice(vehicle.id, 'SYN-B1');
    const second = await newNotice(vehicle.id, 'SYN-B2', 'CAMPAIGN');

    await record({ notice_ids: [first, second], outcome: 'NO_ANSWER' }).expect(
      201,
    );
    const saved = await record({
      notice_ids: [first, second],
      outcome: 'REACHED',
    }).expect(201);
    expect(saved.body.data).toHaveLength(2);

    for (const id of [first, second]) {
      const entries = await history(id).expect(200);
      expect(
        entries.body.data.map((e: { outcome: string; is_current: boolean }) => [
          e.outcome,
          e.is_current,
        ]),
      ).toEqual([
        ['REACHED', true],
        ['NO_ANSWER', false],
      ]);
    }
  });

  it('filters "not contacted" and "resubmission due"', async () => {
    const vehicle = await newVehicle();
    const untouched = await newNotice(vehicle.id, 'SYN-C1');
    const due = await newNotice(vehicle.id, 'SYN-C2');
    const later = await newNotice(vehicle.id, 'SYN-C3');
    const declined = await newNotice(vehicle.id, 'SYN-C4');
    await record({
      notice_ids: [due],
      outcome: 'NO_ANSWER',
      follow_up_on: today,
    }).expect(201);
    await record({
      notice_ids: [later],
      outcome: 'NO_ANSWER',
      follow_up_on: addIsoDays(today, 5),
    }).expect(201);
    await record({
      notice_ids: [declined],
      outcome: 'DECLINED',
      follow_up_on: today,
    }).expect(201);
    const mine = [untouched, due, later, declined];
    const only = (all: string[]) => all.filter((id) => mine.includes(id));

    expect(only(await ids('&contact=NOT_CONTACTED'))).toEqual([untouched]);
    expect(only(await ids('&contact=RESUBMISSION_DUE'))).toEqual([due]);
  });

  it('refuses mixed vehicles, remarks and unknown or foreign notices, and writes nothing', async () => {
    const vehicle = await newVehicle();
    const mine = await newNotice(vehicle.id, 'SYN-D1');
    const otherVehicle = await newNotice((await newVehicle()).id, 'SYN-D2');
    const warning = await newNotice(vehicle.id, 'SYN-D3', 'WARNING');

    const mixed = await record({
      notice_ids: [mine, otherVehicle],
      outcome: 'REACHED',
    }).expect(422);
    expect(mixed.body.code).toBe('VEHICLE_NOTICE_FOLLOW_UP_MIXED_VEHICLES');
    const remark = await record({
      notice_ids: [mine, warning],
      outcome: 'REACHED',
    }).expect(404);
    expect(remark.body.code).toBe('VEHICLE_NOTICE_FOLLOW_UP_NOT_FOUND');
    await record(
      { notice_ids: [mine], outcome: 'REACHED' },
      other.authToken,
    ).expect(404);
    await history(mine, other.authToken).expect(404);
    await record({ notice_ids: [], outcome: 'REACHED' }).expect(400);

    const entries = await history(mine).expect(200);
    expect(entries.body.data).toHaveLength(0);
  });

  it('refuses a technician with 403', async () => {
    const vehicle = await newVehicle();
    const noticeId = await newNotice(vehicle.id, 'SYN-E');
    await record(
      { notice_ids: [noticeId], outcome: 'REACHED' },
      techToken,
    ).expect(403);
    await history(noticeId, techToken).expect(403);
  });
});
