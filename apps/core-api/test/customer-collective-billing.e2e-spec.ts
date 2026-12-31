import request from 'supertest';
import {
  createSiteRoleBearers,
  useVehicleStockSuite,
} from './helpers/vehicle-stock-suite.js';
import { createTenantAwarePrisma } from './tenant-test-utils.js';

jest.setTimeout(120000);

const ROLES = ['ADMIN', 'SALES', 'ACCOUNTING', 'TECH'] as const;
type Role = 'OWNER' | (typeof ROLES)[number];
const FIELD = 'counter_collective_billing';

/** AUT-4526: platform flag, customer setting "Sammelrechnung monatlich" and who may change it. */
describe('Customer collective billing setting (e2e)', () => {
  const suite = useVehicleStockSuite();
  const bearers = {} as Record<Role, string>;

  const call = (
    role: Role,
    method: 'get' | 'post' | 'patch',
    path: string,
    body?: object,
  ) =>
    request(suite.app.getHttpServer())
      [method](`/api${path}`)
      .set('Authorization', bearers[role])
      .send(body);
  const switchSetting = (role: Role, on: unknown, id = suite.buyerId) =>
    call(role, 'patch', `/customers/${id}/collective-billing`, { [FIELD]: on });
  const setFlag = (enabled: boolean) =>
    suite.basePrisma.tenant.update({
      where: { id: suite.tenantId },
      data: { counter_collective_billing_enabled: enabled },
      select: { id: true },
    });
  // The client omits the column by default, so the tests name it.
  const stored = async (id = suite.buyerId) =>
    (
      await suite.prisma.customer.findFirstOrThrow({
        where: { id, tenant_id: suite.tenantId },
        select: { [FIELD]: true },
      })
    )[FIELD];
  const store = (on: boolean) =>
    suite.prisma.customer.update({
      where: { id: suite.buyerId },
      data: { [FIELD]: on },
      select: { id: true },
    });

  beforeAll(async () => {
    Object.assign(bearers, await createSiteRoleBearers(suite, ROLES), {
      OWNER: `Bearer ${suite.authToken}`,
    });
  });

  describe('platform flag off (default)', () => {
    it('is off for a new tenant', async () => {
      const tenant = await suite.basePrisma.tenant.findUniqueOrThrow({
        where: { id: suite.tenantId },
        select: { counter_collective_billing_enabled: true },
      });
      expect(tenant.counter_collective_billing_enabled).toBe(false);
    });

    it('answers 404 to accounting and changes nothing', async () => {
      await switchSetting('ACCOUNTING', true).expect(404);
      expect(await stored()).toBe(false);
    });

    it('has the key in no customer answer, also not nested in a vehicle', async () => {
      await store(true);
      const vehicle = await suite.prisma.vehicle.create({
        data: {
          tenant_id: suite.tenantId,
          customer_id: suite.buyerId,
          make: 'VW',
          model: 'Golf',
          year: 2020,
        },
      });
      const path = `/customers/${suite.buyerId}`;
      const answers = [
        await call('OWNER', 'get', path).expect(200),
        await call('OWNER', 'get', '/customers').expect(200),
        await call('OWNER', 'patch', path, { title: 'Dr.' }).expect(200),
        await call('OWNER', 'patch', `${path}/payment-terms`, {
          payment_terms_days: 14,
        }).expect(200),
        await call('OWNER', 'post', '/customers', {
          first_name: 'Flag',
          last_name: 'Off',
        }).expect(201),
        await call('OWNER', 'get', `/vehicles/${vehicle.id}`).expect(200),
      ];
      await store(false);

      for (const answer of answers) {
        expect(JSON.stringify(answer.body)).not.toContain(FIELD);
      }
    });
  });

  describe('platform flag on', () => {
    beforeAll(() => setFlag(true));
    afterAll(() => setFlag(false));
    beforeEach(() => store(false));

    it('is off for a new customer (spec case 1)', async () => {
      const created = await call('SALES', 'post', '/customers', {
        first_name: 'New',
        last_name: 'Customer',
      }).expect(201);
      const detail = await call(
        'SALES',
        'get',
        `/customers/${created.body.id}`,
      ).expect(200);
      expect(detail.body[FIELD]).toBe(false);
    });

    it.each(['OWNER', 'ADMIN', 'ACCOUNTING'] as const)(
      '%s switches it on (spec case 20)',
      async (role) => {
        const res = await switchSetting(role, true).expect(200);
        expect(res.body[FIELD]).toBe(true);
        expect(res.body).not.toHaveProperty('field_history');
        expect(await stored()).toBe(true);
      },
    );

    it.each(['SALES', 'TECH'] as const)('refuses %s', async (role) => {
      await switchSetting(role, true).expect(403);
      expect(await stored()).toBe(false);
    });

    it('gives accounting no other customer field', async () => {
      const path = `/customers/${suite.buyerId}`;
      await call('ACCOUNTING', 'patch', path, {
        address_street: 'Neugasse 2',
      }).expect(403);
      await call('ACCOUNTING', 'patch', `${path}/collective-billing`, {
        [FIELD]: true,
        address_street: 'Neugasse 2',
      }).expect(400);
      expect(await stored()).toBe(false);
    });

    it('refuses the field on the general routes and a value that is no boolean', async () => {
      await call('ADMIN', 'patch', `/customers/${suite.buyerId}`, {
        [FIELD]: true,
      }).expect(400);
      await call('ADMIN', 'post', '/customers', {
        first_name: 'No',
        last_name: 'Setting',
        [FIELD]: true,
      }).expect(400);
      await switchSetting('ADMIN', 'yes').expect(400);
      expect(await stored()).toBe(false);
    });

    it('refuses a save when someone else changed the setting meanwhile (AUT-4530)', async () => {
      await store(true);

      const res = await call(
        'ACCOUNTING',
        'patch',
        `/customers/${suite.buyerId}/collective-billing`,
        { [FIELD]: false, expected_values: { [FIELD]: false } },
      ).expect(409);

      expect(res.body.code).toBe('CUSTOMER_FIELD_CONFLICT');
      expect(await stored()).toBe(true);
    });

    it('answers 404 for a customer of another tenant and leaves it alone', async () => {
      const other = createTenantAwarePrisma(
        suite.basePrisma,
        suite.otherTenantId,
      );
      const foreign = await other.customer.create({
        data: {
          tenant_id: suite.otherTenantId,
          first_name: 'Foreign',
          last_name: 'Customer',
        },
      });
      await switchSetting('ACCOUNTING', true, foreign.id).expect(404);
      const after = await other.customer.findFirstOrThrow({
        where: { id: foreign.id, tenant_id: suite.otherTenantId },
        select: { [FIELD]: true },
      });
      expect(after[FIELD]).toBe(false);
    });

    it('writes old and new value to the audit log and the customer history', async () => {
      await switchSetting('ACCOUNTING', true).expect(200);

      const log = await call(
        'OWNER',
        'get',
        `/audit-logs?entityType=Customer&entityId=${suite.buyerId}&limit=1`,
      ).expect(200);
      const [entry] = log.body.data as Array<Record<string, unknown>>;
      expect(entry).toMatchObject({
        action: 'UPDATE',
        actorRole: 'ACCOUNTING',
        before: { [FIELD]: false },
        after: { [FIELD]: true },
      });
      expect(entry.changedFields).toContain(FIELD);

      const history = await call(
        'OWNER',
        'get',
        `/customers/${suite.buyerId}/activity?types=audit`,
      ).expect(200);
      const [newest] = history.body.data as Array<{
        summary: { values?: object };
      }>;
      expect(newest.summary.values).toEqual({
        [FIELD]: { from: false, to: true },
      });
    });
  });
});
