import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { formatYearMonth } from '../src/vehicle/pickerl/pickerl-date.util.js';
import {
  cleanupTestTenantGraph,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** AUT-3664: a vehicle marked "due every year" shows the same due month everywhere. */
describe('Pickerl annual vehicles (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let token: string;
  let otherToken: string;
  let vehicleId: string;

  // First registration a year ago this month: due this month as annual vehicle, two years later as car.
  const today = new Date();
  const year = today.getUTCFullYear();
  const month = today.getUTCMonth() + 1;
  const firstRegistration = `${formatYearMonth({ year: year - 1, month })}-01`;
  const dueMonth = formatYearMonth({ year, month });

  const api = () => request(app.getHttpServer());
  const auth = (bearer = token) => ({ Authorization: `Bearer ${bearer}` });

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const tenant = await createTestTenant(prisma, 'aut-3664-annual');
    const other = await createTestTenant(prisma, 'aut-3664-other');
    tenantId = tenant.tenantId;
    otherTenantId = other.tenantId;
    token = createTestAuthToken(app.get(AuthService), tenant);
    otherToken = createTestAuthToken(app.get(AuthService), other);
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenantId);
    await cleanupTestTenantGraph(prisma, otherTenantId);
    await teardownTestApp(app);
  });

  async function listRow(query = '') {
    const response = await api()
      .get(`/api/vehicles/pickerl-due${query}`)
      .set(auth())
      .expect(200);
    return (
      response.body.data as {
        id: string;
        pickerl_due: { due_month: string; status: string };
      }[]
    ).find((row) => row.id === vehicleId);
  }

  it('shows the same due month in vehicle, list, window filter and CSV', async () => {
    const created = await api()
      .post('/api/vehicles')
      .set(auth())
      .send({
        make: 'VW',
        model: 'Taxi',
        year: year - 1,
        plate: 'W-TX3664',
        first_registration_date: firstRegistration,
        pickerl_annual: true,
      })
      .expect(201);
    vehicleId = created.body.id;

    const detail = await api()
      .get(`/api/vehicles/${vehicleId}`)
      .set(auth())
      .expect(200);
    expect(detail.body.pickerl_annual).toBe(true);
    expect(detail.body.pickerl_due).toMatchObject({
      due_month: dueMonth,
      status: 'DUE_SOON',
      next_suggestion: { year: year + 1, month, interval_years: 1 },
    });

    for (const query of ['', '?window=30', '?status=DUE_SOON']) {
      expect((await listRow(query))?.pickerl_due).toMatchObject({
        due_month: dueMonth,
        status: 'DUE_SOON',
      });
    }

    const csv = await api()
      .get('/api/vehicles/pickerl-due/export')
      .set(auth())
      .expect(200);
    const line = csv.text.split('\n').find((row) => row.includes('W-TX3664'));
    expect(line).toContain(dueMonth);
  });

  it('computes an ordinary car again once the flag is removed', async () => {
    await api()
      .patch(`/api/vehicles/${vehicleId}`)
      .set(auth())
      .send({ pickerl_annual: false })
      .expect(200);

    const row = await listRow();
    expect(row?.pickerl_due.status).toBe('OK');
    expect(row?.pickerl_due.due_month).not.toBe(dueMonth);
    expect(await listRow('?window=30')).toBeUndefined();
  });

  it('rejects a flag that is not a boolean', async () => {
    await api()
      .patch(`/api/vehicles/${vehicleId}`)
      .set(auth())
      .send({ pickerl_annual: null })
      .expect(400);
  });

  it('cannot be read or changed by another tenant', async () => {
    await api()
      .patch(`/api/vehicles/${vehicleId}`)
      .set(auth(otherToken))
      .send({ pickerl_annual: true })
      .expect(404);
    const list = await api()
      .get('/api/vehicles/pickerl-due')
      .set(auth(otherToken))
      .expect(200);
    expect(list.body.data).toEqual([]);
  });
});
