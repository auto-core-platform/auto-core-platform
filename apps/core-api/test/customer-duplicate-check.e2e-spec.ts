import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(30000);

/** AUT-2822: the customer dialog asks before it creates a second customer with the same phone or UID. */
describe('Customer duplicate check (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let auth: AuthService;
  let tenantA: TestTenantResult;
  let tenantB: TestTenantResult;
  let tokenA: string;
  let tokenB: string;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get<PrismaService>(PrismaService);
    auth = app.get<AuthService>(AuthService);
    tenantA = await createTestTenant(prisma, 'aut2822a');
    tenantB = await createTestTenant(prisma, 'aut2822b');
    tokenA = createTestAuthToken(auth, tenantA);
    tokenB = createTestAuthToken(auth, tenantB);
  });

  afterAll(async () => {
    if (!app) return;
    try {
      await cleanupTestTenantGraph(prisma, tenantA.tenantId);
      await cleanupTestTenantGraph(prisma, tenantB.tenantId);
    } finally {
      await teardownTestApp(app, prisma);
    }
  });

  const create = (token: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post('/api/customers')
      .set('Authorization', `Bearer ${token}`)
      .send(body)
      .expect(201);

  const lookup = (authorization: string, query: Record<string, string>) =>
    request(app.getHttpServer())
      .get('/api/customers/duplicate-check')
      .query(query)
      .set('Authorization', authorization);

  const check = (token: string, query: Record<string, string>) =>
    lookup(`Bearer ${token}`, query);

  it('WHEN the number is taken THEN every spelling names that customer', async () => {
    const existing = await create(tokenA, {
      first_name: 'Max',
      last_name: 'Mustermann',
      phone: '0664/123 45 67',
    });

    for (const phone of [
      '0664 1234567',
      '+43 664 1234567',
      '0043 (664) 123-4567',
    ]) {
      const res = await check(tokenA, { phone }).expect(200);
      expect(res.body.data).toEqual([
        {
          id: existing.body.id,
          display_name: 'Max Mustermann',
          phone: '0664/123 45 67',
          vat_id: null,
          match_reasons: ['phone'],
        },
      ]);
    }
  });

  it.each([
    ['Erika', '+49 170 1234567', '0049 170 1234567'],
    ['Heidi', '0049 171 7654321', '+49 171 7654321'],
  ])(
    'WHEN %s has a foreign number THEN both country code spellings match',
    async (firstName, saved, typed) => {
      const existing = await create(tokenA, {
        first_name: firstName,
        last_name: 'Deutsch',
        phone: saved,
      });

      for (const phone of [saved, typed]) {
        const res = await check(tokenA, { phone }).expect(200);
        expect(res.body.data).toEqual([
          expect.objectContaining({
            id: existing.body.id,
            match_reasons: ['phone'],
          }),
        ]);
      }
    },
  );

  it('WHEN the UID is taken THEN the company is named', async () => {
    const existing = await create(tokenA, {
      type: 'COMPANY',
      company_name: 'Muster GmbH',
      vat_id: 'ATU12345678',
    });

    const res = await check(tokenA, { vat_id: 'atu 1234 5678' }).expect(200);

    expect(res.body.data).toEqual([
      expect.objectContaining({
        id: existing.body.id,
        display_name: 'Muster GmbH',
        match_reasons: ['vat_id'],
      }),
    ]);
  });

  it('returns nothing for a free number, no input, or another tenant', async () => {
    expect((await check(tokenA, { phone: '0699 9999999' })).body.data).toEqual(
      [],
    );
    expect((await check(tokenA, {}).expect(200)).body.data).toEqual([]);
    expect(
      (await check(tokenB, { phone: '0664 1234567' }).expect(200)).body.data,
    ).toEqual([]);
    expect(
      (await check(tokenB, { vat_id: 'ATU12345678' }).expect(200)).body.data,
    ).toEqual([]);
  });

  it('answers 403 to TECH, who may not read customers here', async () => {
    const bearer = await createMemberBearer(prisma, auth, tenantA, 'TECH');
    await lookup(bearer, { phone: '0664 1234567' }).expect(403);
  });
});
