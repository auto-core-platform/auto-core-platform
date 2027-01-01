import request from 'supertest';
import { openAccountingExportFinancePeriod } from './accounting-export-test-utils.js';
import { viennaIsoDay } from '../src/vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import {
  createSiteRoleBearers,
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
} from './helpers/vehicle-stock-suite.js';

/** AUT-4900 (ADR-0003): a month in closing takes bookings of accounting, admin and owner only. */
describe('Month in closing (e2e)', () => {
  let suite: Awaited<ReturnType<typeof createVehicleStockSuite>>;
  let bearers: Record<'ADMIN' | 'ACCOUNTING' | 'SALES' | 'TECH', string>;
  let companyId: string;
  let otherCompanyId: string;
  let vehicleId: string;
  let billNumber = 0;

  const day = (daysAgo: number) =>
    viennaIsoDay(new Date(Date.now() - daysAgo * 86_400_000));
  const CLOSING_DAY = day(5);
  const IN_MONTH = day(6);
  type Role = keyof typeof bearers;

  const api = (
    role: Role,
    method: 'get' | 'post' | 'patch',
    path: string,
    body?: object,
  ) =>
    request(suite.app.getHttpServer())
      [method](`/api${path}`)
      .set('Authorization', bearers[role])
      .send(body);
  const setClosing = (
    role: Role,
    body: { closing_date: string | null; reason?: string },
    id = companyId,
  ) =>
    api(
      role,
      'patch',
      `/finance/settings/closing-date?legal_entity_id=${id}`,
      body,
    );
  const bookCost = (role: Role) =>
    api(role, 'post', `/vehicle-stock/${vehicleId}/costs`, {
      amount: 100,
      category: 'TRANSPORT',
      postingDate: IN_MONTH,
    });
  const postBill = async (role: Role) => {
    billNumber += 1;
    const draft = await api(role, 'post', '/purchase-invoices', {
      vendorId: suite.vendorId,
      vendorInvoiceNumber: `CLOSING-${billNumber}`,
      invoiceDate: IN_MONTH,
      dueDate: day(0),
      postingDate: IN_MONTH,
      items: [
        { description: 'Teile', quantity: 1, unitPrice: 100, taxRate: 20 },
      ],
    }).expect(201);
    return api(
      role,
      'patch',
      `/purchase-invoices/${draft.body.id as string}/post`,
    );
  };
  const resetTo = (closing: string | null, lock: string | null = null) =>
    suite.prisma.$transaction(async (tx) => {
      const date = (iso: string | null) =>
        iso ? new Date(`${iso}T00:00:00.000Z`) : null;
      await tx.legalEntityFinanceSettings.updateMany({
        where: { tenant_id: suite.tenantId },
        data: { closing_date: null, lock_date: null },
      });
      await tx.legalEntityFinanceSettings.updateMany({
        where: { tenant_id: suite.tenantId, legal_entity_id: companyId },
        data: { closing_date: date(closing), lock_date: date(lock) },
      });
      await tx.financeSettings.updateMany({
        where: { tenant_id: suite.tenantId },
        data: { lock_date: date(lock) },
      });
    });

  beforeAll(async () => {
    suite = await createVehicleStockSuite();
    bearers = await createSiteRoleBearers(suite, [
      'ACCOUNTING',
      'SALES',
      'TECH',
    ] as const).then((rest) => ({
      ...rest,
      ADMIN: `Bearer ${suite.authToken}`,
    }));
    companyId = (
      await suite.prisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: suite.tenantId },
        select: { id: true },
      })
    ).id;
    otherCompanyId = (
      await suite.prisma.legalEntity.create({
        data: {
          tenant_id: suite.tenantId,
          name: 'Zweite GmbH',
          country_iso: 'AT',
        },
        select: { id: true },
      })
    ).id;
    await openAccountingExportFinancePeriod(suite.prisma, suite.tenantId);
    for (const id of [companyId, otherCompanyId]) {
      await api(
        'ADMIN',
        'get',
        `/finance/settings?legal_entity_id=${id}`,
      ).expect(200);
    }
    const { received } = await suite.createAndReceive({
      vin: vin('CLOSING-1'),
      sellerType: 'VENDOR',
    });
    vehicleId = received.vehicle_id as string;
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  it('WHEN accounting starts the closing THEN sales is refused and accounting books on', async () => {
    await resetTo(null);
    await setClosing('ACCOUNTING', { closing_date: CLOSING_DAY }).expect(200);

    const settings = await api(
      'ACCOUNTING',
      'get',
      `/finance/settings?legal_entity_id=${companyId}`,
    ).expect(200);
    expect(settings.body.closing_date.slice(0, 10)).toBe(CLOSING_DAY);

    for (const refused of [await postBill('SALES'), await bookCost('SALES')]) {
      expect(refused.status).toBe(422);
      expect(refused.body).toMatchObject({
        code: 'FISCAL_PERIOD_IN_CLOSING',
        lockDay: CLOSING_DAY,
      });
    }
    expect((await postBill('ACCOUNTING')).status).toBe(200);
    await bookCost('ADMIN').expect(201);

    const history = await suite.prisma.auditLog.findFirstOrThrow({
      where: { tenant_id: suite.tenantId, entity_type: 'FinanceSettings' },
      orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }],
    });
    expect(history).toMatchObject({
      actor_role: 'ACCOUNTING',
      before: { closing_date: null },
      after: { closing_date: `${CLOSING_DAY}T00:00:00.000Z` },
    });
    expect(history.actor_user_id).toBeTruthy();
  });

  it('WHEN a month is in closing THEN the readiness page names its state per company and date fields get the day per role (AUT-4901)', async () => {
    await resetTo(null);
    await suite.basePrisma.user.updateMany({
      where: { firebaseUid: `e2e-accounting-${suite.tenantId}` },
      data: { firstName: 'Anna', lastName: 'Berger' },
    });
    await suite.prisma.legalEntityFinanceSettings.updateMany({
      where: { tenant_id: suite.tenantId },
      data: { period_changed_at: null, period_changed_by_user_id: null },
    });
    await setClosing('ACCOUNTING', { closing_date: CLOSING_DAY }).expect(200);
    const readiness = async (id: string) =>
      (
        await api(
          'ACCOUNTING',
          'get',
          `/finance/accounting-export-readiness?legalEntityId=${id}&dateFrom=${IN_MONTH}&dateTo=${CLOSING_DAY}`,
        ).expect(200)
      ).body;
    const lockFor = async (role: Role) =>
      (await api(role, 'get', '/finance/booking-lock').expect(200)).body;

    const own = await readiness(companyId);
    expect(own).toMatchObject({
      periodClosed: false,
      lockDate: null,
      closingDate: CLOSING_DAY,
      periodChangedByName: 'Anna Berger',
    });
    expect(Date.now() - Date.parse(own.periodChangedAt)).toBeLessThan(60_000);
    expect(await readiness(otherCompanyId)).toMatchObject({
      closingDate: null,
      periodChangedAt: null,
      periodChangedByName: null,
    });

    const inClosing = { lockedUntil: null, closingUntil: CLOSING_DAY };
    expect(await lockFor('ACCOUNTING')).toEqual({
      ...inClosing,
      lockDay: null,
    });
    expect(await lockFor('SALES')).toEqual({
      ...inClosing,
      lockDay: CLOSING_DAY,
    });
    await api('TECH', 'get', '/finance/booking-lock').expect(403);
  });

  it('WHEN the month is locked THEN accounting and admin are refused too, and an unlock lets only them in', async () => {
    await resetTo(null, CLOSING_DAY);
    for (const refused of [
      await postBill('ACCOUNTING'),
      await bookCost('ADMIN'),
    ]) {
      expect(refused.body.code).toBe('FISCAL_PERIOD_LOCKED');
    }

    await api(
      'ADMIN',
      'post',
      `/finance/period-unlock?legal_entity_id=${companyId}`,
      { new_lock_date: null, reason: 'Beleg nachbuchen' },
    ).expect(200);

    expect((await postBill('ACCOUNTING')).status).toBe(200);
    expect((await postBill('SALES')).body.code).toBe(
      'FISCAL_PERIOD_IN_CLOSING',
    );
  });

  it('WHEN another company is in closing THEN sales still books in this one', async () => {
    await resetTo(null);
    await setClosing(
      'ADMIN',
      { closing_date: CLOSING_DAY },
      otherCompanyId,
    ).expect(200);

    await bookCost('SALES').expect(201);
  });

  it('WHEN the date moves back THEN a reason is needed', async () => {
    await resetTo(CLOSING_DAY);

    const refused = await setClosing('ACCOUNTING', {
      closing_date: null,
    }).expect(422);
    expect(refused.body.code).toBe('FISCAL_CLOSING_REASON_REQUIRED');

    await setClosing('ACCOUNTING', {
      closing_date: null,
      reason: 'Zu früh',
    }).expect(200);
    await bookCost('SALES').expect(201);
  });

  it.each(['SALES', 'TECH'] as const)(
    'WHEN %s sets the closing date THEN 403',
    async (role) => {
      await resetTo(null);
      await setClosing(role, { closing_date: CLOSING_DAY }).expect(403);
    },
  );

  it('WHEN the closing date is being set while sales posts THEN the posting waits for it and is refused', async () => {
    await resetTo(null);
    let posting: Promise<request.Response> | undefined;
    await suite.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM finance_settings WHERE tenant_id = ${suite.tenantId} FOR UPDATE`;
        let isAnswered = false;
        posting = bookCost('SALES').then((response) => {
          isAnswered = true;
          return response;
        });
        await new Promise((resolve) => setTimeout(resolve, 1500));
        expect(isAnswered).toBe(false);
        await tx.legalEntityFinanceSettings.updateMany({
          where: { tenant_id: suite.tenantId, legal_entity_id: companyId },
          data: { closing_date: new Date(`${CLOSING_DAY}T00:00:00.000Z`) },
        });
      },
      { timeout: 15_000 },
    );

    expect((await posting!).body.code).toBe('FISCAL_PERIOD_IN_CLOSING');
  });
});
