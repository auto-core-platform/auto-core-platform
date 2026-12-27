import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { withPhoneDigits } from '../src/customer/customer-phone.util.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { withPlateNormalized } from '../src/vehicle/vehicle-plate.util.js';
import { createE2eApp, createE2eTenant } from './helpers/e2e-suite.js';
import { cleanupTestTenantGraph } from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

type Scope = Awaited<ReturnType<typeof createE2eTenant>>;

const SEARCH_INPUTS = [
  'Mustermann',
  'max@example.at',
  'Max Mustermann',
  '+43 664 1234567',
  '0664 1234567',
  'W-12345AB',
  'W12345AB',
  'VWZZZ12345678901',
] as const;

async function seedCustomer(
  scope: Scope,
  data: {
    first_name: string;
    last_name: string;
    email: string;
    phone: string;
    plate: string;
    vin: string;
  },
) {
  const { plate, vin, ...customerData } = data;
  const customer = await scope.prisma.customer.create({
    data: withPhoneDigits({
      tenant_id: scope.tenantId,
      type: 'PRIVATE',
      ...customerData,
    }),
  });
  await scope.prisma.vehicle.create({
    data: withPlateNormalized({
      tenant_id: scope.tenantId,
      customer_id: customer.id,
      make: 'VW',
      model: 'Golf',
      year: 2020,
      plate,
      vin,
    }),
  });
  return customer;
}

describe('Customer list search (cursor and offset)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let primary: Scope;
  let other: Scope;
  let maxId: string;
  let scopeContext: string;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    [primary, other] = await Promise.all([
      createE2eTenant(app, prisma, 'customer-search-primary'),
      createE2eTenant(app, prisma, 'customer-search-other'),
    ]);
    maxId = (
      await seedCustomer(primary, {
        first_name: 'Max',
        last_name: 'Mustermann',
        email: 'max@example.at',
        phone: '+43 664 1234567',
        plate: 'W-12345AB',
        vin: 'VWZZZ12345678901',
      })
    ).id;
    // Decoy of the same tenant and the same data in another tenant: neither may be returned.
    await seedCustomer(primary, {
      first_name: 'Erika',
      last_name: 'Beispiel',
      email: 'erika@example.at',
      phone: '+43 650 7654321',
      plate: 'G-98765XY',
      vin: 'WAUZZZ98765432109',
    });
    await seedCustomer(other, {
      first_name: 'Max',
      last_name: 'Mustermann',
      email: 'max@example.at',
      phone: '+43 664 1234567',
      plate: 'W-12345AB',
      vin: 'VWZZZ12345678901',
    });
    const handshake = await request(app.getHttpServer())
      .post('/api/auth/scope-context')
      .set('Authorization', `Bearer ${primary.authToken}`)
      .expect(200);
    scopeContext = handshake.body.scopeContext as string;
  });

  afterAll(async () => {
    if (!app) return;
    try {
      if (primary) await cleanupTestTenantGraph(prisma, primary.tenantId);
      if (other) await cleanupTestTenantGraph(prisma, other.tenantId);
    } finally {
      await teardownTestApp(app, prisma);
    }
  });

  const get = (query: Record<string, string>) =>
    request(app.getHttpServer())
      .get('/api/customers')
      .query(query)
      .set('Authorization', `Bearer ${primary.authToken}`);

  const ids = (body: { data: { id: string }[] }) => body.data.map((r) => r.id);

  it.each(SEARCH_INPUTS)('offset mode: %s finds exactly Max Mustermann', async (search) => {
    const response = await get({ search, pageSize: '25' }).expect(200);
    expect(ids(response.body)).toEqual([maxId]);
    expect(response.body.meta.total).toBe(1);
  });

  it.each(SEARCH_INPUTS)('cursor mode: %s finds exactly Max Mustermann', async (search) => {
    const response = await get({ search, pagination: 'cursor' })
      .set(SCOPE_CONTEXT_HEADER, scopeContext)
      .expect(200);
    expect(ids(response.body)).toEqual([maxId]);
  });

  it('picker: plates per hit, exact names first, similar names for a typo, own tenant only', async () => {
    const base = { tenant_id: primary.tenantId, type: 'PRIVATE' as const };
    const similar = await primary.prisma.customer.create({
      data: { ...base, first_name: 'Anna', last_name: 'Aichmustermann' },
    });

    const ranked = await get({ search: 'Mustermann', pageSize: '10', picker: 'true' }).expect(200);
    expect(ids(ranked.body)).toEqual([maxId, similar.id]);
    expect(ranked.body.data[0].vehicle_plates).toEqual(['W-12345AB']);
    expect(ranked.body.meta.total).toBe(2);
    expect(ranked.body.meta.similar).toBeUndefined();

    const firstOnly = await get({ search: 'Mustermann', pageSize: '1', picker: 'true' }).expect(200);
    expect(ids(firstOnly.body)).toEqual([maxId]);
    expect(firstOnly.body.meta.total).toBe(2);

    const typo = await get({ search: 'Mustermanm', pageSize: '10', picker: 'true' }).expect(200);
    expect(ids(typo.body)).toContain(maxId);
    expect(typo.body.meta.similar).toBe(true);
    expect(typo.body.data).toHaveLength(typo.body.meta.total);

    const nobody = await get({ search: 'Zzyzxq', pageSize: '10', picker: 'true' }).expect(200);
    expect(nobody.body.data).toEqual([]);
    await primary.prisma.customer.delete({ where: { id: similar.id } });
  });

  it('finds nothing for an unknown plate', async () => {
    const response = await get({ search: 'X-00000ZZ', pageSize: '25' }).expect(200);
    expect(response.body.data).toEqual([]);
  });
});
