import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { AuthService } from '../src/auth/auth.service.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
  createTestTenant,
  runWithTenantContext,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

type LevelBody = Record<string, unknown>;

function level(n: number, overrides: LevelBody = {}): LevelBody {
  return {
    level: n,
    days_after_due: 7 + n * 14,
    payment_deadline_days: 7,
    min_amount: 0,
    text_de: `Stufe ${n}`,
    text_en: `Level ${n}`,
    ...overrides,
  };
}

const URL = '/api/finance/dunning/settings';

describe('Dunning settings (e2e, AUT-1079)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prismaA: PrismaService;
  let tenantAId: string;
  let tenantBId: string;
  let ownerA: string;
  let adminA: string;
  let accountingA: string;
  let salesA: string;
  let techA: string;
  let ownerB: string;

  async function setFlag(prisma: PrismaService, tenantId: string, on: boolean) {
    await runWithTenantContext(tenantId, async () => {
      await prisma.financeSettings.upsert({
        where: { tenant_id: tenantId },
        update: { dunning_enabled: on },
        create: {
          tenant_id: tenantId,
          workshop_order_prefix: 'WO-2026-',
          dunning_enabled: on,
        },
      });
    });
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();

    basePrisma = app.get(PrismaService);
    const authService = app.get(AuthService);
    const suffix = Date.now();
    const tenantA = await createTestTenant(basePrisma, `dunning-a-${suffix}`);
    const tenantB = await createTestTenant(basePrisma, `dunning-b-${suffix}`);
    tenantAId = tenantA.tenantId;
    tenantBId = tenantB.tenantId;
    prismaA = createTenantAwarePrisma(basePrisma, tenantAId);
    const prismaB = createTenantAwarePrisma(basePrisma, tenantBId);

    ownerA = await createMemberBearer(
      basePrisma,
      authService,
      tenantA,
      'OWNER',
    );
    adminA = await createMemberBearer(
      basePrisma,
      authService,
      tenantA,
      'ADMIN',
    );
    accountingA = await createMemberBearer(
      basePrisma,
      authService,
      tenantA,
      'ACCOUNTING',
    );
    salesA = await createMemberBearer(
      basePrisma,
      authService,
      tenantA,
      'SALES',
    );
    techA = await createMemberBearer(basePrisma, authService, tenantA, 'TECH');
    ownerB = await createMemberBearer(
      basePrisma,
      authService,
      tenantB,
      'OWNER',
    );

    await setFlag(prismaA, tenantAId, false);
    await setFlag(prismaB, tenantBId, false);
  });

  afterAll(async () => {
    await teardownTestApp(app);
  });

  beforeEach(async () => {
    await setFlag(prismaA, tenantAId, true);
    await runWithTenantContext(tenantAId, async () => {
      await prismaA.dunningLevel.deleteMany({
        where: { tenant_id: tenantAId },
      });
    });
  });

  it('new tenants have the flag off after the migration default', async () => {
    const fresh = await createTestTenant(
      basePrisma,
      `dunning-fresh-${Date.now()}`,
    );
    const header = await createMemberBearer(
      basePrisma,
      app.get(AuthService),
      fresh,
      'OWNER',
    );
    const res = await request(app.getHttpServer())
      .get('/api/finance/settings')
      .set('Authorization', header)
      .expect(200);
    expect(res.body.dunning_enabled).toBe(false);
    await request(app.getHttpServer())
      .get(URL)
      .set('Authorization', header)
      .expect(404);
  });

  it('answers 404 on every dunning settings endpoint when the flag is off, 200 when on', async () => {
    await setFlag(prismaA, tenantAId, false);
    await request(app.getHttpServer())
      .get(URL)
      .set('Authorization', ownerA)
      .expect(404);
    await request(app.getHttpServer())
      .put(URL)
      .set('Authorization', ownerA)
      .send({ levels: [level(0), level(1)] })
      .expect(404);

    await setFlag(prismaA, tenantAId, true);
    await request(app.getHttpServer())
      .get(URL)
      .set('Authorization', ownerA)
      .expect(200);
    await request(app.getHttpServer())
      .put(URL)
      .set('Authorization', ownerA)
      .send({ levels: [level(0), level(1)] })
      .expect(200);
  });

  it('seeds default levels: no fee ladder, level 0 fee 0, postage empty, B2B flat fee 40 once', async () => {
    const res = await request(app.getHttpServer())
      .get(URL)
      .set('Authorization', ownerA)
      .expect(200);
    expect(res.body.b2b_flat_fee_enabled).toBe(true);
    expect(res.body.b2b_flat_fee_amount).toBe(40);
    expect(res.body.levels.map((l: { level: number }) => l.level)).toEqual([
      0, 1, 2, 3,
    ]);
    for (const entry of res.body.levels) {
      expect(entry.fee_amount_private).toBe(0);
      expect(entry.fee_amount_company).toBe(0);
      expect(entry.postage_amount_private).toBeNull();
      expect(entry.consumer_fee_agb_confirmed).toBe(false);
      expect(entry).not.toHaveProperty('interest_rate');
    }
    expect(res.body.levels[0].days_after_previous).toBeNull();
    expect(res.body.levels[1].days_after_previous).toBe(14);
  });

  it('isolates tenants: another tenant never sees or changes these levels', async () => {
    await runWithTenantContext(tenantBId, async () => {
      await basePrisma.financeSettings.update({
        where: { tenant_id: tenantBId },
        data: { dunning_enabled: true },
      });
    });
    await request(app.getHttpServer())
      .put(URL)
      .set('Authorization', ownerA)
      .send({ levels: [level(0, { text_de: 'nur A' }), level(1)] })
      .expect(200);
    const res = await request(app.getHttpServer())
      .get(URL)
      .set('Authorization', ownerB)
      .expect(200);
    expect(
      res.body.levels.map((l: { text_de: string }) => l.text_de),
    ).not.toContain('nur A');
    await runWithTenantContext(tenantBId, async () => {
      await basePrisma.financeSettings.update({
        where: { tenant_id: tenantBId },
        data: { dunning_enabled: false },
      });
    });
    await request(app.getHttpServer())
      .get(URL)
      .set('Authorization', ownerB)
      .expect(404);
  });

  it('role matrix: ADMIN may update; ACCOUNTING may read only; SALES and TECH get 403', async () => {
    const body = { levels: [level(0), level(1)] };
    await request(app.getHttpServer())
      .put(URL)
      .set('Authorization', adminA)
      .send(body)
      .expect(200);
    await request(app.getHttpServer())
      .get(URL)
      .set('Authorization', accountingA)
      .expect(200);
    await request(app.getHttpServer())
      .put(URL)
      .set('Authorization', accountingA)
      .send(body)
      .expect(403);
    for (const header of [salesA, techA]) {
      await request(app.getHttpServer())
        .get(URL)
        .set('Authorization', header)
        .expect(403);
      await request(app.getHttpServer())
        .put(URL)
        .set('Authorization', header)
        .send(body)
        .expect(403);
    }
  });

  it('answers 422 when days are not strictly ascending', async () => {
    await request(app.getHttpServer())
      .put(URL)
      .set('Authorization', ownerA)
      .send({
        levels: [
          level(0, { days_after_due: 14 }),
          level(1, { days_after_due: 14 }),
        ],
      })
      .expect(422);
  });

  it('answers 422 for a fee on level 0', async () => {
    await request(app.getHttpServer())
      .put(URL)
      .set('Authorization', ownerA)
      .send({ levels: [level(0, { fee_amount_company: 5 }), level(1)] })
      .expect(422);
  });

  it('answers 422 for a PRIVATE fee > 0 without confirmation, 200 with it, and audits the change', async () => {
    const fee = { fee_amount_private: 5 };
    await request(app.getHttpServer())
      .put(URL)
      .set('Authorization', ownerA)
      .send({ levels: [level(0), level(1, fee)] })
      .expect(422);

    const res = await request(app.getHttpServer())
      .put(URL)
      .set('Authorization', ownerA)
      .send({
        levels: [
          level(0),
          level(1, { ...fee, consumer_fee_agb_confirmed: true }),
        ],
      })
      .expect(200);
    expect(res.body.levels[1].fee_amount_private).toBe(5);
    expect(res.body.levels[1].consumer_fee_agb_confirmed).toBe(true);

    const audit = await runWithTenantContext(tenantAId, () =>
      prismaA.auditLog.findMany({
        where: { entity_type: 'DunningLevel', tenant_id: tenantAId },
      }),
    );
    const feeLog = audit.find(
      (row) =>
        (row.after as Record<string, unknown> | null)
          ?.consumer_fee_agb_confirmed === true,
    );
    expect(feeLog).toBeDefined();
    expect(feeLog?.action).toBe('CREATE');
    expect((feeLog?.after as Record<string, unknown>).fee_amount_private).toBe(
      '5',
    );
  });

  it('rejects interest fields with 400', async () => {
    await request(app.getHttpServer())
      .put(URL)
      .set('Authorization', ownerA)
      .send({ levels: [level(0, { interest_rate: 9.2 }), level(1)] })
      .expect(400);
  });

  it('removes levels beyond the submitted set and stores up to five reminders', async () => {
    const six = [0, 1, 2, 3, 4, 5].map((n) => level(n));
    await request(app.getHttpServer())
      .put(URL)
      .set('Authorization', ownerA)
      .send({ levels: six })
      .expect(200);
    const res = await request(app.getHttpServer())
      .put(URL)
      .set('Authorization', ownerA)
      .send({ levels: [level(0), level(1)] })
      .expect(200);
    expect(res.body.levels).toHaveLength(2);
  });

  it('audits a flag toggle with before and after values', async () => {
    await setFlag(prismaA, tenantAId, false);
    await request(app.getHttpServer())
      .patch('/api/finance/settings')
      .set('Authorization', adminA)
      .send({ dunning_enabled: true })
      .expect(200);
    const rows = await runWithTenantContext(tenantAId, () =>
      prismaA.auditLog.findMany({
        where: { entity_type: 'FinanceSettings', tenant_id: tenantAId },
        orderBy: { occurred_at: 'desc' },
        take: 1,
      }),
    );
    expect(rows).toHaveLength(1);
    expect((rows[0].before as Record<string, unknown>).dunning_enabled).toBe(
      false,
    );
    expect((rows[0].after as Record<string, unknown>).dunning_enabled).toBe(
      true,
    );
    expect(rows[0].changed_fields).toContain('dunning_enabled');
  });

  it('refuses the flag toggle for roles without finance.settings.update', async () => {
    await request(app.getHttpServer())
      .patch('/api/finance/settings')
      .set('Authorization', accountingA)
      .send({ dunning_enabled: true })
      .expect(403);
  });
});
