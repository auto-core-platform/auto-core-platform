import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma, RksvMode } from '@prisma/client';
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

describe('German cash register, slice 1 (AUT-4488, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let authService: AuthService;
  let tenantA: TestTenantResult;
  let tenantB: TestTenantResult;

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
    tenantA = await createTestTenant(prisma, 'aut4488-a');
    tenantB = await createTestTenant(prisma, 'aut4488-b');
  });

  afterEach(async () => {
    for (const { tenantId } of [tenantA, tenantB]) {
      await purgeCashTables(tenantId);
      await cleanupTestTenantGraph(prisma, tenantId).catch(() => undefined);
    }
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  async function purgeCashTables(tenantId: string) {
    await runWithTenantContext(tenantId, () =>
      prisma.$transaction(async (tx) => {
        await enableLegacyMigrationPurgeFlag(tx);
        const where = { tenant_id: tenantId };
        await tx.cashMovementLine.deleteMany({ where });
        await tx.cashMovementTender.deleteMany({ where });
        await tx.cashMovement.deleteMany({ where });
        await tx.cashClosing.deleteMany({ where });
        await tx.cashRegister.deleteMany({ where });
      }),
    );
  }

  function authHeader(tenant: TestTenantResult) {
    return `Bearer ${createTestAuthToken(authService, tenant)}`;
  }

  async function siteOf(tenant: TestTenantResult) {
    return createTenantAwarePrisma(
      prisma,
      tenant.tenantId,
    ).site.findFirstOrThrow({ where: { tenant_id: tenant.tenantId } });
  }

  async function useCountry(tenant: TestTenantResult, country: 'AT' | 'DE') {
    const site = await siteOf(tenant);
    await createTenantAwarePrisma(prisma, tenant.tenantId).legalEntity.update({
      where: { id: site.legal_entity_id },
      data: { country_iso: country },
    });
    return site;
  }

  function patchEntity(
    tenant: TestTenantResult,
    entityId: string,
    body: object,
  ) {
    return request(app.getHttpServer())
      .patch(`/legal-entities/${entityId}`)
      .set('Authorization', authHeader(tenant))
      .send(body);
  }

  function registersUrl(siteId: string) {
    return `/sites/${siteId}/cash-registers`;
  }

  async function germanSiteInTseMode(tenant: TestTenantResult) {
    const site = await useCountry(tenant, 'DE');
    await patchEntity(tenant, site.legal_entity_id, {
      rksvMode: 'REQUIRED_ACP_TSE',
      vatTaxation: 'AGREED',
    }).expect(200);
    return site;
  }

  async function createRegister(
    tenant: TestTenantResult,
    siteId: string,
    name = 'Werkstatt',
  ) {
    const response = await request(app.getHttpServer())
      .post(registersUrl(siteId))
      .set('Authorization', authHeader(tenant))
      .send({ name })
      .expect(201);
    return response.body as { id: string; serialNumber: string };
  }

  describe('fiscal mode', () => {
    it.each([
      ['DE', 'REQUIRED_ACP_RKSV'],
      ['AT', 'REQUIRED_ACP_TSE'],
    ] as const)(
      'case 1: refuses a %s legal entity set to %s',
      async (country, rksvMode) => {
        const site = await useCountry(tenantA, country);

        const response = await patchEntity(tenantA, site.legal_entity_id, {
          rksvMode,
          vatTaxation: 'AGREED',
        }).expect(422);

        expect(response.body.code).toBe(
          'FISCAL_MODE_NOT_AVAILABLE_FOR_COUNTRY',
        );
        const stored = await createTenantAwarePrisma(
          prisma,
          tenantA.tenantId,
        ).legalEntity.findFirstOrThrow({
          where: { id: site.legal_entity_id },
        });
        expect(stored.rksv_mode).toBe(RksvMode.OFF);
      },
    );

    it('case 28: refuses a company taxed on payments received', async () => {
      const site = await useCountry(tenantA, 'DE');

      const response = await patchEntity(tenantA, site.legal_entity_id, {
        rksvMode: 'REQUIRED_ACP_TSE',
        vatTaxation: 'RECEIVED',
      }).expect(422);

      expect(response.body.code).toBe('FISCAL_MODE_NOT_AVAILABLE_FOR_TAXATION');
    });

    it('asks for the taxation and keeps the answer', async () => {
      const site = await useCountry(tenantA, 'DE');

      const missing = await patchEntity(tenantA, site.legal_entity_id, {
        rksvMode: 'REQUIRED_ACP_TSE',
      }).expect(422);
      expect(missing.body.code).toBe('FISCAL_MODE_TAXATION_REQUIRED');

      const saved = await patchEntity(tenantA, site.legal_entity_id, {
        rksvMode: 'REQUIRED_ACP_TSE',
        vatTaxation: 'AGREED',
      }).expect(200);
      expect(saved.body).toMatchObject({
        rksv_mode: 'REQUIRED_ACP_TSE',
        vat_taxation: 'AGREED',
      });
    });

    it('case 2: an Austrian site with ACP signing can set up registers and keeps its mode', async () => {
      const site = await useCountry(tenantA, 'AT');
      const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
      await tenantPrisma.legalEntity.update({
        where: { id: site.legal_entity_id },
        data: { rksv_mode: RksvMode.REQUIRED_ACP_RKSV },
      });

      const saved = await patchEntity(tenantA, site.legal_entity_id, {
        rksvMode: 'REQUIRED_ACP_RKSV',
        phone: '+43 1 234',
      }).expect(200);
      expect(saved.body.rksv_mode).toBe('REQUIRED_ACP_RKSV');

      const list = await request(app.getHttpServer())
        .get(registersUrl(site.id))
        .set('Authorization', authHeader(tenantA))
        .expect(200);
      expect(list.body).toMatchObject({
        blocker: null,
        country: 'AT',
        finanzOnlineVerifiedAt: null,
        registers: [],
      });
    });
  });

  describe('register setup', () => {
    it('creates a test register that is not set up yet and lists it', async () => {
      const site = await germanSiteInTseMode(tenantA);

      const created = await createRegister(tenantA, site.id);

      expect(created).toMatchObject({
        name: 'Werkstatt',
        env: 'TEST',
        state: 'PENDING_SETUP',
      });
      expect(created.serialNumber).toMatch(/^[^/_]{1,70}$/);
      const list = await request(app.getHttpServer())
        .get(registersUrl(site.id))
        .set('Authorization', authHeader(tenantA))
        .expect(200);
      expect(list.body).toEqual({
        blocker: null,
        country: 'DE',
        finanzOnlineVerifiedAt: null,
        registers: [created],
        limits: { smallExpense: 100, countDifference: 10, privateOwner: false },
      });
    });

    it('refuses a second register of the same name and a blank name', async () => {
      const site = await germanSiteInTseMode(tenantA);
      await createRegister(tenantA, site.id);

      const taken = await request(app.getHttpServer())
        .post(registersUrl(site.id))
        .set('Authorization', authHeader(tenantA))
        .send({ name: 'Werkstatt' })
        .expect(409);
      expect(taken.body.code).toBe('CASH_REGISTER_NAME_TAKEN');

      await request(app.getHttpServer())
        .post(registersUrl(site.id))
        .set('Authorization', authHeader(tenantA))
        .send({ name: '   ' })
        .expect(400);
    });

    it('refuses a register while the mode is not ACP with TSE', async () => {
      const site = await useCountry(tenantA, 'DE');

      const response = await request(app.getHttpServer())
        .post(registersUrl(site.id))
        .set('Authorization', authHeader(tenantA))
        .send({ name: 'Werkstatt' })
        .expect(422);

      expect(response.body.code).toBe('CASH_REGISTER_NOT_AVAILABLE');
    });

    it('hides the site and registers of another tenant', async () => {
      const site = await germanSiteInTseMode(tenantA);
      await createRegister(tenantA, site.id);

      await request(app.getHttpServer())
        .get(registersUrl(site.id))
        .set('Authorization', authHeader(tenantB))
        .expect(404);
      await request(app.getHttpServer())
        .post(registersUrl(site.id))
        .set('Authorization', authHeader(tenantB))
        .send({ name: 'Fremd' })
        .expect(404);
    });

    it('lists only the registers of the asked site, and only for members of it', async () => {
      const site = await germanSiteInTseMode(tenantA);
      await createRegister(tenantA, site.id);
      const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
      const other = await tenantPrisma.site.create({
        data: {
          tenant_id: tenantA.tenantId,
          legal_entity_id: site.legal_entity_id,
          code: 'ZWEI',
          name: 'Zweiter Standort',
        },
      });

      // AUT-4924: an owner needs the site membership like everybody else.
      await request(app.getHttpServer())
        .get(registersUrl(other.id))
        .set('Authorization', authHeader(tenantA))
        .expect(404);
      const { user_id } = await tenantPrisma.siteMembership.findFirstOrThrow({
        where: { tenant_id: tenantA.tenantId, site_id: site.id },
      });
      const membership = await tenantPrisma.siteMembership.create({
        data: { tenant_id: tenantA.tenantId, user_id, site_id: other.id },
      });
      const list = await request(app.getHttpServer())
        .get(registersUrl(other.id))
        .set('Authorization', authHeader(tenantA))
        .expect(200);
      expect(list.body.registers).toEqual([]);
      await tenantPrisma.siteMembership.delete({
        where: { id: membership.id },
      });

      await tenantPrisma.tenantMember.updateMany({
        where: { tenant_id: tenantA.tenantId },
        data: { role: 'ACCOUNTING' },
      });
      const accounting = { ...tenantA, role: 'ACCOUNTING' as const };
      await request(app.getHttpServer())
        .get(registersUrl(site.id))
        .set('Authorization', authHeader(accounting))
        .expect(200);
      await request(app.getHttpServer())
        .get(registersUrl(other.id))
        .set('Authorization', authHeader(accounting))
        .expect(404);
      await request(app.getHttpServer())
        .post(registersUrl(site.id))
        .set('Authorization', authHeader(accounting))
        .send({ name: 'Teile' })
        .expect(403);
    });
  });

  describe('database freeze', () => {
    async function fixture() {
      const site = await germanSiteInTseMode(tenantA);
      const register = await createRegister(tenantA, site.id);
      const db = createTenantAwarePrisma(prisma, tenantA.tenantId);
      const scope = { tenant_id: tenantA.tenantId, site_id: site.id };
      let number = 0;
      const draft = (
        over: Partial<Prisma.CashMovementUncheckedCreateInput> = {},
      ) =>
        db.cashMovement.create({
          data: {
            ...scope,
            register_id: register.id,
            country: 'DE',
            number: (number += 1),
            user_id: 'user',
            started_at: new Date(),
            idempotency_key: randomUUID(),
            ...over,
          },
        });
      const line = (movementId: string, amount: string) =>
        db.cashMovementLine.create({
          data: {
            ...scope,
            movement_id: movementId,
            business_case: 'FORDERUNGSAUFLOESUNG',
            vat_key: 5,
            amount,
          },
        });
      const tender = (movementId: string, amount: string) =>
        db.cashMovementTender.create({
          data: { ...scope, movement_id: movementId, kind: 'CASH', amount },
        });
      const update = (
        id: string,
        data: Prisma.CashMovementUncheckedUpdateInput,
      ) => db.cashMovement.update({ where: { id }, data });
      const pending = async (
        over: Partial<Prisma.CashMovementUncheckedCreateInput> = {},
      ) => {
        const movement = await draft(over);
        await line(movement.id, '119.00');
        await tender(movement.id, '119.00');
        return update(movement.id, { signing_state: 'PENDING' });
      };
      const signed = async (
        over: Partial<Prisma.CashMovementUncheckedCreateInput> = {},
      ) => {
        const movement = await pending(over);
        return update(movement.id, {
          signing_state: 'SIGNED',
          tse_data: { counter: 1 },
        });
      };
      return {
        db,
        scope,
        register,
        draft,
        line,
        tender,
        update,
        pending,
        signed,
      };
    }

    it('refuses to change or delete a signed movement, its lines and its tenders', async () => {
      const { db, line, update, signed } = await fixture();
      const movement = await signed();

      await expect(update(movement.id, { reason: 'later' })).rejects.toThrow(
        /frozen in state SIGNED/,
      );
      await expect(
        update(movement.id, { tse_data: { counter: 2 } }),
      ).rejects.toThrow(/frozen in state SIGNED/);
      await expect(
        update(movement.id, { signing_state: 'CANCELLED' }),
      ).rejects.toThrow(/frozen in state SIGNED/);
      await expect(
        db.cashMovement.delete({ where: { id: movement.id } }),
      ).rejects.toThrow(/never deleted/);
      await expect(line(movement.id, '1.00')).rejects.toThrow(/frozen/);
      await expect(
        db.cashMovementLine.updateMany({
          where: { movement_id: movement.id },
          data: { amount: '1.00' },
        }),
      ).rejects.toThrow(/frozen/);
      await expect(
        db.cashMovementTender.deleteMany({
          where: { movement_id: movement.id },
        }),
      ).rejects.toThrow(/frozen/);
    });

    it('purges a signed movement and its signed correction as the tenant purge does', async () => {
      const { db, signed } = await fixture();
      const original = await signed();
      const correction = await signed({ corrects_movement_id: original.id });
      // The statement of tools/tenant-restore/purge-tenant-data.sql.
      const clearCorrections = (tx: Prisma.TransactionClient) =>
        tx.$executeRaw`UPDATE "cash_movements" SET "corrects_movement_id" = NULL WHERE "tenant_id" = ${tenantA.tenantId}`;

      await expect(
        runWithTenantContext(tenantA.tenantId, () =>
          prisma.$transaction(clearCorrections),
        ),
      ).rejects.toThrow(/frozen in state SIGNED/);
      // The purge flag opens nothing but the self-reference.
      await expect(
        runWithTenantContext(tenantA.tenantId, () =>
          prisma.$transaction(async (tx) => {
            await enableLegacyMigrationPurgeFlag(tx);
            await tx.cashMovement.update({
              where: { id: correction.id, tenant_id: tenantA.tenantId },
              data: { corrects_movement_id: null, reason: 'x' },
            });
          }),
        ),
      ).rejects.toThrow(/frozen in state SIGNED/);

      await runWithTenantContext(tenantA.tenantId, () =>
        prisma.$transaction(async (tx) => {
          await enableLegacyMigrationPurgeFlag(tx);
          await clearCorrections(tx);
          const where = { tenant_id: tenantA.tenantId };
          await tx.cashMovementLine.deleteMany({ where });
          await tx.cashMovementTender.deleteMany({ where });
          await tx.cashMovement.deleteMany({ where });
        }),
      );

      expect(await db.cashMovement.count()).toBe(0);
    });

    it.each(['PENDING', 'CANCELLED'] as const)(
      'freezes a movement once it left DRAFT for %s',
      async (state) => {
        const { draft, update, pending } = await fixture();
        const movement =
          state === 'PENDING'
            ? await pending()
            : await update((await draft()).id, { signing_state: state });

        await expect(update(movement.id, { reason: 'x' })).rejects.toThrow(
          new RegExp(`frozen in state ${state}`),
        );
        await expect(
          update(movement.id, { started_at: new Date(0) }),
        ).rejects.toThrow(/identity/);
      },
    );

    it('freezes an Austrian movement that needs no signature', async () => {
      const site = await useCountry(tenantA, 'AT');
      const db = createTenantAwarePrisma(prisma, tenantA.tenantId);
      const register = await db.cashRegister.create({
        data: {
          tenant_id: tenantA.tenantId,
          site_id: site.id,
          legal_entity_id: site.legal_entity_id,
          country: 'AT',
          name: 'Kassa',
          env: 'TEST',
        },
      });
      const movement = await db.cashMovement.create({
        data: {
          tenant_id: tenantA.tenantId,
          site_id: site.id,
          register_id: register.id,
          country: 'AT',
          number: 1,
          user_id: 'user',
          started_at: new Date(),
          idempotency_key: randomUUID(),
        },
      });
      const update = (data: Prisma.CashMovementUncheckedUpdateInput) =>
        db.cashMovement.update({ where: { id: movement.id }, data });

      await update({ signing_state: 'NOT_REQUIRED' });

      await expect(update({ reason: 'x' })).rejects.toThrow(
        /frozen in state NOT_REQUIRED/,
      );
    });

    it('allows NOT_REQUIRED only in Austria and only a DRAFT as start', async () => {
      const { draft, update } = await fixture();

      await expect(
        update((await draft()).id, { signing_state: 'NOT_REQUIRED' }),
      ).rejects.toThrow(/cash_movements_not_required_at_check/);
      await expect(draft({ signing_state: 'SIGNED' })).rejects.toThrow(
        /starts as an open DRAFT/,
      );
    });

    it('refuses to leave DRAFT when lines and tenders differ', async () => {
      const { draft, line, tender, update } = await fixture();
      const movement = await draft();
      await line(movement.id, '100.00');
      await tender(movement.id, '90.00');

      await expect(
        update(movement.id, { signing_state: 'PENDING' }),
      ).rejects.toThrow(/differ/);
    });

    it('fills the late answer of a failed signature once', async () => {
      const { update, pending } = await fixture();
      const movement = await pending();
      await update(movement.id, {
        signing_state: 'UNSIGNED_TSE_FAILURE',
        error_text: 'timeout',
      });

      await update(movement.id, {
        late_answer: { counter: 7 },
        late_answer_at: new Date(),
      });

      await expect(
        update(movement.id, { late_answer: { counter: 8 } }),
      ).rejects.toThrow(/written once/);
      await expect(
        update(movement.id, { signing_state: 'SIGNED' }),
      ).rejects.toThrow(/frozen/);
    });

    it('refuses changes to a closed day and movements added to it', async () => {
      const { db, scope, register, draft, update, signed } = await fixture();
      const movement = await signed();
      const open = await signed();
      const closing = await runWithTenantContext(tenantA.tenantId, () =>
        prisma.$transaction(async (tx) => {
          const row = await tx.cashClosing.create({
            data: {
              ...scope,
              register_id: register.id,
              number: 1,
              period_start: new Date(0),
              period_end: new Date(),
              opening_cash: 0,
              expected_cash: 119,
              counted_cash: 119,
              difference: 0,
              totals: {},
              user_id: 'user',
            },
          });
          await tx.cashMovement.update({
            where: { id: movement.id, tenant_id: tenantA.tenantId },
            data: { closing_id: row.id },
          });
          return row;
        }),
      );

      await db.cashClosing.update({
        where: { id: closing.id },
        data: { export_state: 'COMPLETED' },
      });
      await expect(
        db.cashClosing.update({
          where: { id: closing.id },
          data: { counted_cash: 1 },
        }),
      ).rejects.toThrow(/closed day never changes/);
      await expect(
        db.cashClosing.delete({ where: { id: closing.id } }),
      ).rejects.toThrow(/never deleted/);
      // Neither an old movement nor a back-dated new one joins the closed day.
      await expect(update(open.id, { closing_id: closing.id })).rejects.toThrow(
        /takes no further movement/,
      );
      await expect(update(movement.id, { closing_id: null })).rejects.toThrow(
        /written once/,
      );
      await expect(draft({ started_at: new Date(1) })).rejects.toThrow(
        /closed period/,
      );
    });
  });
});
