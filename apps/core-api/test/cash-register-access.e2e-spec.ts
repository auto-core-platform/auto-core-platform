import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { type TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { enableLegacyMigrationPurgeFlag } from '../src/prisma/fixtures/legacy-migration-purge-flag.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

type Person = { userId: string; bearer: string };
// The demo user is refused before any route without a sign-in grant; cash-access.permissions.spec.ts covers it.
const ROLES = ['OWNER', 'ADMIN', 'ACCOUNTING', 'SALES', 'TECH'] as const;

/** One row per action of the role table: path, body and the roles that may. */
const EVERYBODY_AT_THE_REGISTER = ['OWNER', 'ADMIN', 'ACCOUNTING', 'SALES'];
const ROWS = [
  ['payment', {}, EVERYBODY_AT_THE_REGISTER],
  ['receipt-reprint', {}, EVERYBODY_AT_THE_REGISTER],
  ['expense', { amount: 20 }, EVERYBODY_AT_THE_REGISTER],
  ['transfer', {}, EVERYBODY_AT_THE_REGISTER],
  ['credit-payout', {}, ['OWNER', 'ADMIN', 'ACCOUNTING']],
  ['closing', { difference: 0 }, EVERYBODY_AT_THE_REGISTER],
  ['private-movement', {}, ['OWNER', 'ADMIN']],
] as const;

describe('Cash register: who may do what (AUT-4575, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let authService: AuthService;
  let tenant: TestTenantResult;
  let siteId: string;
  let registerId: string;
  let people: Record<(typeof ROLES)[number], Person>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    prisma = app.get<PrismaService>(PrismaService);
    authService = app.get<AuthService>(AuthService);
  });

  beforeEach(async () => {
    tenant = await createTestTenant(prisma, 'aut4575');
    const db = createTenantAwarePrisma(prisma, tenant.tenantId);
    const site = await db.site.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
    });
    siteId = site.id;
    const register = await db.cashRegister.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: site.id,
        legal_entity_id: site.legal_entity_id,
        country: 'DE',
        name: 'Werkstatt',
        serial_number: `ACP-${randomUUID().replaceAll('-', '')}`,
        env: 'TEST',
      },
    });
    registerId = register.id;
    const entries = await Promise.all(
      ROLES.map(async (role) => [role, await addPerson(role)] as const),
    );
    people = Object.fromEntries(entries) as typeof people;
  });

  afterEach(async () => {
    await runWithTenantContext(tenant.tenantId, () =>
      prisma.$transaction(async (tx) => {
        await enableLegacyMigrationPurgeFlag(tx);
        const where = { tenant_id: tenant.tenantId };
        await tx.cashMovement.deleteMany({ where });
        await tx.cashClosing.deleteMany({ where });
        await tx.cashRegister.deleteMany({ where });
      }),
    );
    await cleanupTestTenantGraph(prisma, tenant.tenantId).catch(
      () => undefined,
    );
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  /** A member of the tenant who works at the site. */
  async function addPerson(
    role: TenantMemberRole,
    tag: string = role,
    name = tag,
  ): Promise<Person> {
    const firebaseUid = `aut4575-${tag}-${tenant.tenantId}`;
    const email = `${tag}-${tenant.tenantId}@example.com`.toLowerCase();
    const user = await prisma.user.create({
      data: {
        firebaseUid,
        email,
        firstName: name,
        active_tenant_id: tenant.tenantId,
        memberships: {
          create: { tenant_id: tenant.tenantId, role, is_active: true },
        },
      },
    });
    await createTenantAwarePrisma(
      prisma,
      tenant.tenantId,
    ).siteMembership.create({
      data: { tenant_id: tenant.tenantId, site_id: siteId, user_id: user.id },
    });
    const token = createTestAuthToken(authService, {
      ...tenant,
      firebaseUid,
      email,
      role,
    });
    return { userId: user.id, bearer: `Bearer ${token}` };
  }

  const base = () => `/sites/${siteId}/cash-registers`;

  function call(
    person: Person,
    method: 'get' | 'post' | 'put',
    path: string,
    body?: object,
  ) {
    const pending = request(app.getHttpServer())
      [method](`${base()}${path}`)
      .set('Authorization', person.bearer);
    return body ? pending.send(body) : pending;
  }

  const clear = (person: Person, action: string, body: object = {}) =>
    call(person, 'post', `/${registerId}/clearances/${action}`, body);

  const confirm = (person: Person, approvalId: string) =>
    call(person, 'post', `/${registerId}/approvals/${approvalId}/confirm`, {});

  /** A payment as AUT-4489 will book it: only the columns the correction rule reads. */
  async function payment(
    by: Person,
    startedAt = new Date(),
    atRegister = registerId,
  ) {
    const db = createTenantAwarePrisma(prisma, tenant.tenantId);
    const number = (await db.cashMovement.count()) + 1;
    const movement = await db.cashMovement.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        register_id: atRegister,
        country: 'DE',
        number,
        user_id: by.userId,
        started_at: startedAt,
        idempotency_key: randomUUID(),
      },
    });
    return movement.id;
  }

  describe('role table', () => {
    it.each(ROWS)('%s', async (action, body, allowed) => {
      for (const role of ROLES) {
        const response = await clear(people[role], action, body);
        expect([role, response.status]).toEqual([
          role,
          (allowed as readonly string[]).includes(role) ? 200 : 403,
        ]);
      }
    });

    it('correct a payment: everybody at the register their own, TECH none', async () => {
      for (const role of ROLES) {
        const movementId = await payment(people[role]);
        const response = await clear(people[role], 'correction', {
          movementId,
        });
        expect([role, response.status]).toEqual([
          role,
          EVERYBODY_AT_THE_REGISTER.includes(role) ? 200 : 403,
        ]);
      }
    });

    it('set up a register and change limits: owner and admin only', async () => {
      const limits = { smallExpense: 100, countDifference: 10 };
      for (const role of ROLES) {
        const may = role === 'OWNER' || role === 'ADMIN';
        const changed = await call(people[role], 'put', '/limits', limits);
        const users = await call(people[role], 'put', `/${registerId}/users`, {
          userIds: [],
        });
        expect([role, changed.status, users.status]).toEqual([
          role,
          may ? 200 : 403,
          may ? 200 : 403,
        ]);
        // Creating needs the fiscal mode too, so an allowed role reaches the business check (422).
        const created = await call(people[role], 'post', '', { name: 'Neu' });
        expect([role, created.status]).toEqual([role, may ? 422 : 403]);
      }
    });
  });

  describe('users of a register', () => {
    it('refuses a user who is not on the list, and lets an empty list admit the site', async () => {
      await call(people.OWNER, 'put', `/${registerId}/users`, {
        userIds: [people.ACCOUNTING.userId],
      }).expect(200);

      const refused = await clear(people.SALES, 'payment').expect(403);
      expect(refused.body.code).toBe('CASH_REGISTER_USER_NOT_LISTED');
      // Also an owner who is not on the list.
      await clear(people.OWNER, 'payment').expect(403);
      await clear(people.ACCOUNTING, 'payment').expect(200);

      await call(people.OWNER, 'put', `/${registerId}/users`, {
        userIds: [],
      }).expect(200);
      await clear(people.SALES, 'payment').expect(200);
    });

    it('offers only users of the site whose role may take payments, and accepts no others', async () => {
      const list = await call(
        people.ACCOUNTING,
        'get',
        `/${registerId}/users`,
      ).expect(200);
      const ids = (list.body.candidates as Array<{ id: string }>).map(
        (candidate) => candidate.id,
      );
      expect(ids).toEqual(
        expect.arrayContaining(
          [people.OWNER, people.ADMIN, people.ACCOUNTING, people.SALES].map(
            (person) => person.userId,
          ),
        ),
      );
      expect(ids).not.toContain(people.TECH.userId);

      const refused = await call(people.OWNER, 'put', `/${registerId}/users`, {
        userIds: [people.TECH.userId],
      }).expect(422);
      expect(refused.body.code).toBe('CASH_REGISTER_USER_NOT_ELIGIBLE');
    });

    it('keeps a listed user who lost eligibility on the list, so the register stays restricted', async () => {
      const userIds = [people.SALES.userId];
      await call(people.OWNER, 'put', `/${registerId}/users`, {
        userIds,
      }).expect(200);
      await createTenantAwarePrisma(
        prisma,
        tenant.tenantId,
      ).tenantMember.updateMany({
        where: { tenant_id: tenant.tenantId, user_id: people.SALES.userId },
        data: { role: 'TECH' },
      });

      const list = await call(
        people.OWNER,
        'get',
        `/${registerId}/users`,
      ).expect(200);
      expect(list.body).toMatchObject({
        userIds,
        ineligible: [{ id: people.SALES.userId, name: 'SALES' }],
      });
      const saved = await call(people.OWNER, 'put', `/${registerId}/users`, {
        userIds,
      }).expect(200);
      expect(saved.body.userIds).toEqual(userIds);
      const refused = await clear(people.ACCOUNTING, 'payment').expect(403);
      expect(refused.body.code).toBe('CASH_REGISTER_USER_NOT_LISTED');
    });
  });

  describe('correcting a payment', () => {
    it('refuses service on the payment of a colleague, accounting may', async () => {
      const colleague = await addPerson('SALES', 'colleague');
      const movementId = await payment(colleague);

      const refused = await clear(people.SALES, 'correction', {
        movementId,
      }).expect(403);
      expect(refused.body.code).toBe('CASH_CORRECTION_NOT_ALLOWED');

      await clear(people.ACCOUNTING, 'correction', { movementId }).expect(200);
    });

    it('refuses service on the own payment of an earlier day', async () => {
      const twoDaysAgo = new Date(Date.now() - 48 * 60 * 60 * 1000);
      const movementId = await payment(people.SALES, twoDaysAgo);

      const refused = await clear(people.SALES, 'correction', {
        movementId,
      }).expect(403);

      expect(refused.body.code).toBe('CASH_CORRECTION_NOT_ALLOWED');
      await clear(people.OWNER, 'correction', { movementId }).expect(200);
    });

    it('refuses service on the own payment after the closing', async () => {
      const startedAt = new Date();
      const movementId = await payment(people.SALES, startedAt);
      await runWithTenantContext(tenant.tenantId, () =>
        prisma.$transaction(async (tx) => {
          const closing = await tx.cashClosing.create({
            data: {
              tenant_id: tenant.tenantId,
              site_id: siteId,
              register_id: registerId,
              number: 1,
              period_start: new Date(startedAt.getTime() - 1000),
              period_end: new Date(startedAt.getTime() + 1000),
              opening_cash: 0,
              expected_cash: 0,
              counted_cash: 0,
              difference: 0,
              totals: {},
              user_id: people.OWNER.userId,
            },
          });
          await tx.cashMovement.update({
            where: { id: movementId, tenant_id: tenant.tenantId },
            data: { signing_state: 'CANCELLED' },
          });
          await tx.cashMovement.update({
            where: { id: movementId, tenant_id: tenant.tenantId },
            data: { closing_id: closing.id },
          });
        }),
      );

      const refused = await clear(people.SALES, 'correction', {
        movementId,
      }).expect(403);
      expect(refused.body.code).toBe('CASH_CORRECTION_NOT_ALLOWED');
    });

    it('does not find a movement of another register', async () => {
      const db = createTenantAwarePrisma(prisma, tenant.tenantId);
      const first = await db.cashRegister.findFirstOrThrow({
        where: { id: registerId, tenant_id: tenant.tenantId },
      });
      const second = await db.cashRegister.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: siteId,
          legal_entity_id: first.legal_entity_id,
          country: 'DE',
          name: 'Theke',
          serial_number: `ACP-${randomUUID().replaceAll('-', '')}`,
          env: 'TEST',
        },
      });
      const movementId = await payment(people.SALES, new Date(), second.id);

      await clear(people.SALES, 'correction', { movementId }).expect(404);
    });
  });

  describe('limits and the second person', () => {
    it.each([
      ['closing', { difference: 10 }],
      ['closing', { difference: -10 }],
      ['expense', { amount: 100 }],
    ])('service: %s %j needs no second person', async (action, body) => {
      const response = await clear(people.SALES, action, body).expect(200);
      expect(response.body).toEqual({ approvalId: null });
    });

    it.each([
      ['closing', { difference: 10.01 }],
      ['closing', { difference: -10.01 }],
      ['expense', { amount: 100.01 }],
    ])('service: %s %j needs a second person', async (action, body) => {
      const response = await clear(people.SALES, action, body).expect(200);
      expect(response.body.approvalId).toEqual(expect.any(String));
    });

    it.each(['OWNER', 'ADMIN', 'ACCOUNTING'] as const)(
      '%s has no limit',
      async (role) => {
        const expense = await clear(people[role], 'expense', {
          amount: 5000,
        }).expect(200);
        const closing = await clear(people[role], 'closing', {
          difference: -500,
        }).expect(200);

        expect([expense.body, closing.body]).toEqual([
          { approvalId: null },
          { approvalId: null },
        ]);
      },
    );

    it('uses the limits the company changed', async () => {
      await call(people.ADMIN, 'put', '/limits', {
        smallExpense: 30,
        countDifference: 0,
      }).expect(200);

      const expense = await clear(people.SALES, 'expense', { amount: 30.01 });
      const closing = await clear(people.SALES, 'closing', {
        difference: 0.01,
      });
      const list = await call(people.ADMIN, 'get', '').expect(200);

      expect(expense.body.approvalId).toEqual(expect.any(String));
      expect(closing.body.approvalId).toEqual(expect.any(String));
      expect(list.body.limits).toEqual({
        smallExpense: 30,
        countDifference: 0,
        privateOwner: false,
      });
    });

    it('lets another allowed person confirm in their own session and stores both names', async () => {
      const asked = await clear(people.SALES, 'closing', {
        difference: -10.01,
      }).expect(200);

      const waiting = await call(
        people.ACCOUNTING,
        'get',
        `/${registerId}/approvals`,
      ).expect(200);
      expect(waiting.body.data).toEqual([
        expect.objectContaining({
          id: asked.body.approvalId,
          action: 'CLOSING',
          amount: -10.01,
          requestedByName: 'SALES',
          confirmedAt: null,
        }),
      ]);
      expect(waiting.body.nextCursor).toBeNull();

      const confirmed = await confirm(
        people.ACCOUNTING,
        asked.body.approvalId,
      ).expect(200);
      expect(confirmed.body).toMatchObject({
        requestedByName: 'SALES',
        confirmedByName: 'ACCOUNTING',
        confirmedAt: expect.any(String),
      });
      const again = await confirm(people.OWNER, asked.body.approvalId).expect(
        409,
      );
      expect(again.body.code).toBe('CASH_APPROVAL_ALREADY_CONFIRMED');
    });

    it('lists a new request first while more than one page of older ones is open', async () => {
      await createTenantAwarePrisma(
        prisma,
        tenant.tenantId,
      ).cashApproval.createMany({
        data: Array.from({ length: 50 }, () => ({
          tenant_id: tenant.tenantId,
          register_id: registerId,
          action: 'EXPENSE' as const,
          amount: 150,
          requested_by_user_id: people.SALES.userId,
          requested_at: new Date(Date.now() - 60_000),
        })),
      });
      const asked = await clear(people.SALES, 'expense', {
        amount: 151,
      }).expect(200);
      const list = (query = '') =>
        call(
          people.ACCOUNTING,
          'get',
          `/${registerId}/approvals${query}`,
        ).expect(200);

      const first = await list();
      const second = await list(`?cursor=${first.body.nextCursor}`);

      expect(first.body.data).toHaveLength(50);
      expect(first.body.data[0].id).toBe(asked.body.approvalId);
      expect(second.body.data).toHaveLength(1);
      expect(second.body.nextCursor).toBeNull();
      const ids = [...first.body.data, ...second.body.data].map(
        (approval: { id: string }) => approval.id,
      );
      expect(new Set(ids).size).toBe(51);
    });

    it('refuses the same person confirming the own action', async () => {
      // Asked as SALES; the same person is promoted before confirming.
      const asked = await clear(people.SALES, 'expense', {
        amount: 150,
      }).expect(200);
      await createTenantAwarePrisma(
        prisma,
        tenant.tenantId,
      ).tenantMember.updateMany({
        where: { tenant_id: tenant.tenantId, user_id: people.SALES.userId },
        data: { role: 'ADMIN' },
      });

      const refused = await confirm(people.SALES, asked.body.approvalId).expect(
        403,
      );

      expect(refused.body.code).toBe('CASH_APPROVAL_SAME_PERSON');
    });

    it('refuses service and a person who is not on the register as second person', async () => {
      const asked = await clear(people.SALES, 'expense', {
        amount: 150,
      }).expect(200);
      const colleague = await addPerson('SALES', 'colleague');

      await confirm(colleague, asked.body.approvalId).expect(403);
      await call(people.OWNER, 'put', `/${registerId}/users`, {
        userIds: [people.SALES.userId],
      }).expect(200);
      const refused = await confirm(people.ADMIN, asked.body.approvalId).expect(
        403,
      );

      expect(refused.body.code).toBe('CASH_REGISTER_USER_NOT_LISTED');
    });
  });
});
