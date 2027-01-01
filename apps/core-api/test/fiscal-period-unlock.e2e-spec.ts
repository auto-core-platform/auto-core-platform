import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { viennaIsoDay } from '../src/vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
} from './helpers/vehicle-stock-suite.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
} from './tenant-test-utils.js';

/** AUT-2921: "Periode entsperren" is the only way to move a fiscal lock date back (ADR-0003). */
describe('Fiscal period unlock (e2e)', () => {
  let suite: Awaited<ReturnType<typeof createVehicleStockSuite>>;
  const bearers: Record<string, string> = {};
  let primaryEntityId: string;
  let secondEntityId: string;

  const DAY_MS = 24 * 60 * 60 * 1000;
  /** Calendar days relative to the run, so the dates stay in the past on any day. */
  const day = (daysAgo: number) =>
    viennaIsoDay(new Date(Date.now() - daysAgo * DAY_MS));
  const atMidnight = (isoDay: string) => new Date(`${isoDay}T00:00:00.000Z`);
  const http = () => suite.app.getHttpServer();

  beforeAll(async () => {
    suite = await createVehicleStockSuite();
    const basePrisma = suite.app.get<PrismaService>(PrismaService);
    const prisma = createTenantAwarePrisma(basePrisma, suite.tenantId);
    for (const role of ['OWNER', 'ACCOUNTING', 'SALES', 'TECH'] as const) {
      bearers[role] = await createMemberBearer(
        prisma,
        suite.app.get(AuthService),
        // createMemberBearer derives the member's identity from the tenant id and role.
        { tenantId: suite.tenantId, firebaseUid: '', email: '', role: 'ADMIN' },
        role,
      );
    }
    bearers.ADMIN = `Bearer ${suite.authToken}`;
    primaryEntityId = (
      await suite.prisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: suite.tenantId },
        select: { id: true },
      })
    ).id;
    secondEntityId = (
      await suite.prisma.legalEntity.create({
        data: {
          tenant_id: suite.tenantId,
          name: 'Zweite GmbH',
          country_iso: 'AT',
        },
        select: { id: true },
      })
    ).id;
    // Otherwise the first unlock creates the row and adds a CREATE history entry.
    await suite.prisma.financeSettings.upsert({
      where: { tenant_id: suite.tenantId },
      update: {},
      create: { tenant_id: suite.tenantId, workshop_order_prefix: 'WO-2026-' },
    });
  });

  afterAll(async () => {
    await suite.prisma.accountingExport.deleteMany({
      where: { tenant_id: suite.tenantId },
    });
    await disposeVehicleStockSuite(suite);
  });

  const lockAll = (isoDay: string | null) =>
    seedTenantLockDate(
      suite.prisma,
      suite.tenantId,
      isoDay ? atMidnight(isoDay) : null,
    );

  const lockDateOf = async (legalEntityId: string) =>
    (
      await suite.prisma.legalEntityFinanceSettings.findFirstOrThrow({
        where: { tenant_id: suite.tenantId, legal_entity_id: legalEntityId },
      })
    ).lock_date
      ?.toISOString()
      .slice(0, 10) ?? null;

  const unlock = (
    role: string,
    body: Record<string, unknown>,
    legalEntityId = primaryEntityId,
  ) =>
    request(http())
      .post('/api/finance/period-unlock')
      .query({ legal_entity_id: legalEntityId })
      .set('Authorization', bearers[role])
      .send(body);

  /** Every history entry of the settings record, so a second one without a reason cannot hide. */
  const historyEntries = () =>
    suite.prisma.auditLog.findMany({
      where: { tenant_id: suite.tenantId, entity_type: 'FinanceSettings' },
      orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }],
    });

  it.each(['OWNER', 'ADMIN'])(
    'WHEN %s unlocks with a reason THEN the date moves back and the history names person, dates and reason',
    async (role) => {
      await lockAll(day(1));
      const entriesBefore = (await historyEntries()).length;

      const response = await unlock(role, {
        new_lock_date: day(10),
        reason: `  Tippfehler ${role}  `,
      }).expect(200);

      expect(response.body).toEqual({ lockDate: day(10) });
      expect(await lockDateOf(primaryEntityId)).toBe(day(10));
      const tenantRow = await suite.prisma.financeSettings.findFirstOrThrow({
        where: { tenant_id: suite.tenantId },
      });
      expect(tenantRow.lock_date?.toISOString().slice(0, 10)).toBe(day(10));
      const entries = await historyEntries();
      expect(entries).toHaveLength(entriesBefore + 1);
      const [entry] = entries;
      expect(entry).toMatchObject({
        changed_fields: [
          'closing_date',
          'legal_entity_name',
          'lock_date',
          'unlock_reason',
        ],
        action: 'UPDATE',
        actor_role: role,
        before: {
          closing_date: null,
          lock_date: atMidnight(day(1)).toISOString(),
        },
        after: {
          // The month opens for accounting only (AUT-4900).
          closing_date: atMidnight(day(1)).toISOString(),
          lock_date: atMidnight(day(10)).toISOString(),
          unlock_reason: `Tippfehler ${role}`,
        },
      });
      expect(entry.actor_user_id).toBeTruthy();
      expect(entry.occurred_at).toBeInstanceOf(Date);
    },
  );

  it.each(['ACCOUNTING', 'SALES', 'TECH'])(
    'WHEN %s calls preview or unlock THEN 403 FISCAL_PERIOD_UNLOCK_FORBIDDEN and nothing changes',
    async (role) => {
      await lockAll(day(1));
      const entriesBefore = (await historyEntries()).length;

      const preview = await request(http())
        .get('/api/finance/period-unlock')
        .set('Authorization', bearers[role])
        .expect(403);
      const response = await unlock(role, {
        new_lock_date: null,
        reason: 'nicht erlaubt',
      }).expect(403);

      expect(preview.body.code).toBe('FISCAL_PERIOD_UNLOCK_FORBIDDEN');
      expect(response.body.code).toBe('FISCAL_PERIOD_UNLOCK_FORBIDDEN');
      expect(await lockDateOf(primaryEntityId)).toBe(day(1));
      expect(await historyEntries()).toHaveLength(entriesBefore);
    },
  );

  it.each([
    ['no reason', { new_lock_date: null }],
    ['a blank reason', { new_lock_date: null, reason: '   ' }],
    ['no new date', { reason: 'Grund' }],
    [
      'an impossible date',
      { new_lock_date: `${day(0).slice(0, 4)}-02-31`, reason: 'Grund' },
    ],
  ])(
    'WHEN the request has %s THEN 400 and nothing changes',
    async (_, body) => {
      await lockAll(day(1));

      await unlock('ADMIN', body).expect(400);

      expect(await lockDateOf(primaryEntityId)).toBe(day(1));
    },
  );

  it.each([
    ['the same day', day(5), day(5)],
    ['a later day', day(5), day(2)],
    ['nothing locked', null, day(5)],
  ])(
    'WHEN the new date is %s THEN 422 FISCAL_PERIOD_UNLOCK_NOT_EARLIER',
    async (_, current, next) => {
      await lockAll(current);

      const response = await unlock('ADMIN', {
        new_lock_date: next,
        reason: 'Grund',
      }).expect(422);

      expect(response.body.code).toBe('FISCAL_PERIOD_UNLOCK_NOT_EARLIER');
      expect(await lockDateOf(primaryEntityId)).toBe(current);
    },
  );

  it('WHEN an earlier date is sent without the unlock action THEN FISCAL_LOCK_DATE_CANNOT_REWIND', async () => {
    await lockAll(day(1));

    const response = await request(http())
      .patch('/api/finance/settings')
      .query({ legal_entity_id: primaryEntityId })
      .set('Authorization', bearers.OWNER)
      .send({ lock_date: day(10) })
      .expect(422);

    expect(response.body.code).toBe('FISCAL_LOCK_DATE_CANNOT_REWIND');
    expect(await lockDateOf(primaryEntityId)).toBe(day(1));
  });

  it('WHEN one legal entity is unlocked THEN the other stays locked, and a foreign entity is not found', async () => {
    await lockAll(day(1));
    const entriesBefore = (await historyEntries()).length;

    await unlock(
      'ADMIN',
      { new_lock_date: null, reason: 'Nur diese Firma' },
      secondEntityId,
    ).expect(200);

    expect(await historyEntries()).toHaveLength(entriesBefore + 1);
    expect(await lockDateOf(secondEntityId)).toBeNull();
    expect(await lockDateOf(primaryEntityId)).toBe(day(1));

    const foreign = await request(http())
      .post('/api/finance/period-unlock')
      .query({ legal_entity_id: primaryEntityId })
      .set('Authorization', `Bearer ${suite.otherAuthToken}`)
      .send({ new_lock_date: null, reason: 'fremd' })
      .expect(404);
    expect(foreign.body.code).not.toBe('FISCAL_PERIOD_UNLOCK_FORBIDDEN');
    expect(await lockDateOf(primaryEntityId)).toBe(day(1));
  });

  it('WHEN the reopened period was exported THEN the preview lists that export only', async () => {
    await lockAll(day(1));
    const exportRun = (from: string, to: string, key: string) =>
      suite.prisma.accountingExport.create({
        data: {
          tenant_id: suite.tenantId,
          legal_entity_id: primaryEntityId,
          date_from: atMidnight(from),
          date_to: atMidnight(to),
          profile_snapshot: {},
          document_manifest: [],
          site_ids: [],
          file_bytes: Buffer.from('x'),
          file_sha256: key,
          byte_length: 1,
          row_count: 1,
          document_count: 1,
          idempotency_key: key,
          request_hash: key,
        },
      });
    await exportRun(day(40), day(31), 'unlock-before');
    const reopened = await exportRun(day(20), day(2), 'unlock-reopened');
    const preview = (query: Record<string, string>) =>
      request(http())
        .get('/api/finance/period-unlock')
        .query({ legal_entity_id: primaryEntityId, ...query })
        .set('Authorization', bearers.ADMIN)
        .expect(200);

    const partial = await preview({ new_lock_date: day(30) });
    const everything = await preview({});

    expect(partial.body.currentLockDate).toBe(day(1));
    expect(partial.body.exports).toEqual([
      expect.objectContaining({
        id: reopened.id,
        dateFrom: day(20),
        dateTo: day(2),
      }),
    ]);
    expect(everything.body.exports).toHaveLength(2);
  });

  it('WHEN the period is unlocked THEN a document dated in it can be booked again', async () => {
    await lockAll(null);
    const { received } = await suite.createAndReceive({
      vin: vin('UNLOCK-BOOK'),
      sellerType: 'VENDOR',
    });
    const bookYesterday = () =>
      request(http())
        .post(`/api/vehicle-stock/${received.vehicle_id as string}/costs`)
        .set('Authorization', bearers.ADMIN)
        .send({ amount: 100, category: 'TRANSPORT', postingDate: day(1) });
    await lockAll(day(1));
    const blocked = await bookYesterday().expect(422);
    expect(blocked.body.code).toBe('FISCAL_PERIOD_LOCKED');

    await unlock('ADMIN', {
      new_lock_date: day(3),
      reason: 'Beleg nachbuchen',
    }).expect(200);

    await bookYesterday().expect(201);
  });
});
