import { INestApplication } from '@nestjs/common';
import { CustomFieldEntity, CustomFieldType } from '@prisma/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp, createE2eTenant } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  cleanupTestUsers,
  createTestPlatformAdmin,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(30000);

const MIGRATION_SQL = readFileSync(
  resolve(
    process.cwd(),
    'prisma/migrations/20270125102000_aut4280_custom_fields_workshop_order/migration.sql',
  ),
  'utf8',
);

/** The columns the migration meets, as they were before it. */
const OLD_SCHEMA = `
  CREATE TYPE "CustomFieldEntity" AS ENUM ('CUSTOMER', 'VEHICLE');
  CREATE TABLE "custom_field_definitions" (
    "id" TEXT PRIMARY KEY, "entity" "CustomFieldEntity" NOT NULL, "label" VARCHAR(60) NOT NULL, "options" JSONB);
  CREATE TABLE "tenants" ("id" TEXT PRIMARY KEY, "custom_fields_enabled" BOOLEAN NOT NULL DEFAULT false);
  CREATE TABLE "workshop_orders" ("id" TEXT PRIMARY KEY);
  CREATE TABLE "vehicles" ("id" TEXT PRIMARY KEY, "custom_fields" JSONB NOT NULL DEFAULT '{}');
  INSERT INTO "custom_field_definitions" VALUES ('d1', 'VEHICLE', 'Flotte', '["A","B"]');
  INSERT INTO "tenants" VALUES ('off', false), ('on', true);
  INSERT INTO "workshop_orders" VALUES ('o1');
  INSERT INTO "vehicles" VALUES ('v1', '{"flotte":"A"}');
`;

describe('Custom fields schema for workshop orders (AUT-4280, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createE2eTenant>>;

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    tenant = await createE2eTenant(app, basePrisma, 'aut4280');
  });

  afterAll(async () => {
    if (!app) return;
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  it('CF29 WHEN the migration runs THEN definitions, values and tenant settings are unchanged and nothing is printed', async () => {
    const schema = `aut4280_${Date.now()}`;
    const client = new pg.Client({
      connectionString: process.env.DATABASE_URL,
    });
    await client.connect();
    try {
      await client.query(`CREATE SCHEMA "${schema}"`);
      await client.query(`SET search_path TO "${schema}"`);
      await client.query(OLD_SCHEMA);

      await client.query(MIGRATION_SQL);
      await client.query(`INSERT INTO "tenants" ("id") VALUES ('new')`);

      const rows = async (table: string) =>
        (await client.query(`SELECT * FROM "${table}" ORDER BY "id"`)).rows;
      expect(await rows('custom_field_definitions')).toEqual([
        {
          id: 'd1',
          entity: 'VEHICLE',
          label: 'Flotte',
          options: ['A', 'B'],
          print_on_invoice: false,
          label_en: null,
          option_labels_en: null,
          version: 1,
        },
      ]);
      expect(await rows('vehicles')).toEqual([
        { id: 'v1', custom_fields: { flotte: 'A' }, owner_change_count: 0 },
      ]);
      expect(await rows('workshop_orders')).toEqual([
        { id: 'o1', custom_fields: {}, vehicle_owner_change_count: 0 },
      ]);
      expect(await rows('tenants')).toEqual([
        { id: 'new', custom_fields_enabled: true },
        { id: 'off', custom_fields_enabled: false },
        { id: 'on', custom_fields_enabled: true },
      ]);
    } finally {
      await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await client.end();
    }
  });

  it('CF42 WHEN the platform operator creates a tenant THEN custom fields are on and existing tenants keep their setting', async () => {
    const admin = await createTestPlatformAdmin(basePrisma);
    const token = app.get(AuthService).createTestToken({
      sub: admin.firebaseUid,
      email: admin.email,
      platformRole: 'SUPER_ADMIN',
    });
    await basePrisma.tenant.update({
      where: { id: tenant.tenantId },
      data: { custom_fields_enabled: false },
    });
    let createdId: string | undefined;
    try {
      const { body } = await request(app.getHttpServer())
        .post('/api/platform/tenants')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'AUT-4280 new', slug: `aut4280-new-${Date.now()}` })
        .expect(201);
      createdId = body.id;

      expect(body.customFieldsEnabled).toBe(true);
      const existing = await basePrisma.tenant.findFirstOrThrow({
        where: { id: tenant.tenantId },
        select: { custom_fields_enabled: true },
      });
      expect(existing.custom_fields_enabled).toBe(false);
    } finally {
      if (createdId) await cleanupTestTenantGraph(basePrisma, createdId);
      await cleanupTestUsers(basePrisma, [admin.userId]);
    }
  });

  it('WHEN a select option of a workshop order field is replaced THEN orders change and vehicles do not', async () => {
    await basePrisma.tenant.update({
      where: { id: tenant.tenantId },
      data: { custom_fields_enabled: true },
    });
    const { prisma, tenantId, authToken } = tenant;
    const definition = await prisma.customFieldDefinition.create({
      data: {
        tenant_id: tenantId,
        entity: CustomFieldEntity.WORKSHOP_ORDER,
        key: 'lane',
        label: 'Lane',
        type: CustomFieldType.SELECT,
        options: ['Gold', 'Silber'],
        purpose: 'Flottenabrechnung',
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'VW',
        model: 'Golf',
        year: 2023,
        custom_fields: { lane: 'Gold' },
      },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        order_number: 'AUT4280-1',
        vehicle_id: vehicle.id,
        custom_fields: { lane: 'Gold' },
      },
    });
    const auth = { Authorization: `Bearer ${authToken}` };

    await request(app.getHttpServer())
      .get(`/api/custom-fields/definitions/${definition.id}/usage`)
      .set(auth)
      .expect(200)
      .expect({ total: 1, values: [{ value: 'Gold', count: 1 }] });
    await request(app.getHttpServer())
      .patch(`/api/custom-fields/definitions/${definition.id}`)
      .set(auth)
      .send({
        version: 1,
        options: ['Silber'],
        option_replacements: [{ from: 'Gold', to: 'Silber' }],
      })
      .expect(200);

    const storedOrder = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: order.id },
      select: { custom_fields: true },
    });
    expect(storedOrder.custom_fields).toEqual({ lane: 'Silber' });
    const storedVehicle = await prisma.vehicle.findFirstOrThrow({
      where: { id: vehicle.id },
    });
    expect(storedVehicle.custom_fields).toEqual({ lane: 'Gold' });
    const audits = await prisma.auditLog.findMany({
      where: { tenant_id: tenantId, entity_id: order.id },
    });
    expect(audits.length).toBeGreaterThan(0);
    expect(JSON.stringify(audits)).not.toMatch(/Gold|Silber/);
  });
});
