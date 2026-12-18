import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp, createE2eTenant } from './helpers/e2e-suite.js';
import { cleanupTestTenantGraph } from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(30000);

/** AUT-2477: DTO validation answers with a code and `field_issues`, never with raw validator text. */
describe('API validation field issues (e2e)', () => {
  let app: INestApplication;
  let tenant: Awaited<ReturnType<typeof createE2eTenant>>;

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    tenant = await createE2eTenant(
      app,
      app.get<PrismaService>(PrismaService),
      'aut2477',
    );
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(tenant.prisma, tenant.tenantId);
    await teardownTestApp(app);
  });

  const send = (path: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${tenant.authToken}`)
      .send(body);

  it('WHEN a customer has no name THEN CUSTOMER_NAME_REQUIRED, not a "too long" issue', async () => {
    const response = await send('/api/customers', {}).expect(400);
    expect(response.body.code).toBe('CUSTOMER_NAME_REQUIRED');
    expect(JSON.stringify(response.body)).not.toMatch(/shorter than/);
  });

  it('WHEN e-mail is invalid and a property is unknown THEN every field is listed', async () => {
    const response = await send('/api/customers', {
      first_name: 'A',
      last_name: 'B',
      email: 'kein-email',
      foo: 1,
      phone: 'abc',
    }).expect(400);
    // AUT-2470: an invalid phone gives the response its own customer code.
    expect(response.body.code).toBe('CUSTOMER_VALIDATION_FAILED');
    expect(response.body.field_issues).toEqual(
      expect.arrayContaining([
        { field: 'email', code: 'invalid_email' },
        { field: 'foo', code: 'unknown_property' },
        { field: 'phone', code: 'invalid_phone' },
      ]),
    );
    expect(response.body.message).toBe('Validation failed');
  });

  const phoneRefusal = {
    code: 'CUSTOMER_VALIDATION_FAILED',
    field_issues: [{ field: 'phone', code: 'invalid_phone' }],
  };

  it('WHEN a customer is created with phone "abc" only THEN 400 and no customer is stored (AUT-2470)', async () => {
    const count = async () =>
      (
        await request(app.getHttpServer())
          .get('/api/customers/capped-count')
          .set('Authorization', `Bearer ${tenant.authToken}`)
          .expect(200)
      ).body.count as number;
    const before = await count();
    const response = await send('/api/customers', {
      last_name: 'Telefontest',
      phone: 'abc',
    }).expect(400);
    expect(response.body).toMatchObject(phoneRefusal);
    expect(await count()).toBe(before);
  });

  it('WHEN a customer phone is patched to "abc" THEN 400 and the stored phone is unchanged (AUT-2470)', async () => {
    const created = await send('/api/customers', {
      last_name: 'Telefontest',
      phone: '+43 664 1234567',
    }).expect(201);
    const url = `/api/customers/${created.body.id as string}`;
    const refused = await request(app.getHttpServer())
      .patch(url)
      .set('Authorization', `Bearer ${tenant.authToken}`)
      .send({ phone: 'abc' })
      .expect(400);
    expect(refused.body).toMatchObject(phoneRefusal);
    const stored = await request(app.getHttpServer())
      .get(url)
      .set('Authorization', `Bearer ${tenant.authToken}`)
      .expect(200);
    expect(stored.body.phone).toBe('+43 664 1234567');
  });

  it('WHEN a vehicle sale has no price THEN VEHICLE_SALE_PRICE_REQUIRED, not too large', async () => {
    const response = await send('/api/vehicle-sales', {}).expect(400);
    expect(response.body.code).toBe('VEHICLE_SALE_PRICE_REQUIRED');
    expect(response.body.field_issues).toEqual(
      expect.arrayContaining([
        { field: 'sale_price', code: 'VEHICLE_SALE_PRICE_REQUIRED' },
      ]),
    );
  });

  it('WHEN a vehicle sale price is not a number THEN VEHICLE_SALE_PRICE_INVALID', async () => {
    const response = await send('/api/vehicle-sales', {
      sale_price: 'abc',
    }).expect(400);
    expect(response.body.code).toBe('VEHICLE_SALE_PRICE_INVALID');
    expect(response.body.field_issues).toEqual(
      expect.arrayContaining([
        { field: 'sale_price', code: 'VEHICLE_SALE_PRICE_INVALID' },
      ]),
    );
  });

  it('WHEN a list query is invalid THEN the custom-field list pipe answers with field_issues too', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/customers?pageSize=abc&nope=1')
      .set('Authorization', `Bearer ${tenant.authToken}`)
      .expect(400);
    expect(response.body.code).toBe('VALIDATION_FAILED');
    expect(response.body.message).toBe('Validation failed');
    expect(
      (response.body.field_issues as { field: string }[]).map((i) => i.field),
    ).toEqual(expect.arrayContaining(['nope']));
  });
});
