import {
  CustomFieldEntity,
  CustomFieldType,
  ImportEntityType,
} from '@prisma/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import request from 'supertest';
import {
  createImportTestClient,
  setupImportE2eSuite,
} from './helpers/import-e2e-suite.js';

const MIGRATION = resolve(
  process.cwd(),
  'prisma/migrations/20270104130000_aut4647_audit_vehicle_custom_fields/migration.sql',
);
const OLD_VALUE = 'Tankkarte-ALT-4647';
const NEW_VALUE = 'Tankkarte-NEU-4647';
const OMITTED = '[OMITTED]';

describe('Vehicle custom field values stay out of the audit log (AUT-4647, e2e)', () => {
  const suite = setupImportE2eSuite('aut4647');
  const client = createImportTestClient(suite, {
    entityType: ImportEntityType.VEHICLE,
    sourceSystem: 'legacy-dms',
    headers: ['external_id', 'make', 'model', 'year', 'plate', 'card'],
    mapping: {
      external_id: 'external_id',
      make: 'make',
      model: 'model',
      year: 'year',
      plate: 'plate',
      'custom_fields.card': 'card',
    },
    auditEntityTypes: ['Vehicle', 'VEHICLE'],
  });

  const http = () => request(suite.app.getHttpServer());
  const auth = () => `Bearer ${suite.token}`;

  const enableCustomField = async () => {
    await suite.basePrisma.tenant.update({
      where: { id: suite.tenant.tenantId },
      data: { custom_fields_enabled: true },
    });
    await suite.prisma.customFieldDefinition.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        entity: CustomFieldEntity.VEHICLE,
        key: 'card',
        label: 'Tankkarte',
        type: CustomFieldType.TEXT,
        purpose: 'Flottenabrechnung',
        personal_data: true,
      },
    });
  };

  const allAuditRows = () =>
    suite.prisma.auditLog.findMany({
      where: { tenant_id: suite.tenant.tenantId },
    });

  const expectNoValue = (rows: unknown) => {
    expect(JSON.stringify(rows)).not.toContain(OLD_VALUE);
    expect(JSON.stringify(rows)).not.toContain(NEW_VALUE);
  };

  const createCustomer = async (): Promise<string> => {
    const { body } = await http()
      .post('/api/customers')
      .set('Authorization', auth())
      .send({ type: 'PRIVATE', first_name: 'Paula', last_name: 'Feldwert' })
      .expect(201);
    return body.id;
  };

  const createVehicle = (customerId: string) =>
    suite.prisma.vehicle.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        customer_id: customerId,
        make: 'VW',
        model: 'Golf',
        year: 2020,
        custom_fields: { card: OLD_VALUE },
      },
    });

  const patchCard = (vehicleId: string, card: string) =>
    http()
      .patch(`/api/vehicles/${vehicleId}`)
      .set('Authorization', auth())
      .send({ custom_fields: { card } })
      .expect(200);

  const checkChain = () =>
    http()
      .post('/api/audit-logs/integrity/check')
      .set('Authorization', auth())
      .expect(200);

  it('WHEN a custom field of a vehicle changes THEN the audit log names the field but holds no value', async () => {
    await enableCustomField();
    const vehicle = await createVehicle(await createCustomer());

    await patchCard(vehicle.id, NEW_VALUE);

    const rows = await suite.prisma.auditLog.findMany({
      where: { tenant_id: suite.tenant.tenantId, entity_id: vehicle.id },
    });
    const update = rows.find((row) => row.action === 'UPDATE')!;
    expect(update.changed_fields).toContain('custom_fields');
    expect(update.diff).toMatchObject({
      custom_fields: { before: OMITTED, after: OMITTED },
    });
    expectNoValue(await allAuditRows());
  });

  it('WHEN a customer is erased THEN the audit log holds no custom field value of their vehicles', async () => {
    await enableCustomField();
    const customerId = await createCustomer();
    const vehicle = await createVehicle(customerId);
    await patchCard(vehicle.id, NEW_VALUE);

    await http()
      .post(`/api/customers/${customerId}/erase`)
      .set('Authorization', auth())
      .expect(201);

    const stored = await suite.prisma.vehicle.findFirstOrThrow({
      where: { id: vehicle.id, tenant_id: suite.tenant.tenantId },
    });
    expect(stored.custom_fields).toEqual({});
    expectNoValue(await allAuditRows());
  });

  it('WHEN an import that changed a custom field is undone THEN the old value returns and no value is logged', async () => {
    await enableCustomField();
    const row = (card: string) => ({
      external_id: 'V-1',
      make: 'VW',
      model: 'Golf',
      year: '2020',
      plate: 'W-AUT4647',
      card,
    });
    const first = await client.dryRun([row(OLD_VALUE)], {
      allow_missing_vin: true,
    });
    await client.applyJob(first.id);
    const second = await client.dryRun([row(NEW_VALUE)], {
      allow_missing_vin: true,
      update_existing: true,
    });
    await client.applyJob(second.id);
    const vehicle = () =>
      suite.prisma.vehicle.findFirstOrThrow({
        where: { tenant_id: suite.tenant.tenantId },
      });
    expect((await vehicle()).custom_fields).toEqual({ card: NEW_VALUE });

    await http()
      .post(`/api/imports/${second.id}/undo`)
      .set('Authorization', auth())
      .send({ confirmedEntityIds: [] })
      .expect(200);

    expect((await vehicle()).custom_fields).toEqual({ card: OLD_VALUE });
    const undoRows = (await client.audits(second.id)).filter(
      (audit) => audit.entity_type === 'VEHICLE',
    );
    expect(undoRows).toHaveLength(1);
    expectNoValue(await allAuditRows());
  });

  it('WHEN the migration runs THEN stored vehicle values are removed, the rest stays and the chain verifies', async () => {
    const tenantId = suite.tenant.tenantId;
    // Distinct, ascending times: rows of the same millisecond would be chained in random id order.
    let seeded = 0;
    const insert = (
      entityType: string,
      data: { before?: object; after?: object; diff?: object },
    ) =>
      suite.prisma.auditLog.create({
        data: {
          tenant_id: tenantId,
          entity_type: entityType,
          entity_id: `${entityType}-1`,
          action: 'UPDATE',
          actor_type: 'USER',
          occurred_at: new Date(Date.now() - 60_000 + (seeded += 1) * 1000),
          ...data,
        },
      });
    const untouched = await insert('CustomFieldDefinition', {
      after: { label: 'Tankkarte' },
    });
    const vehicle = await insert('Vehicle', {
      before: { plate: 'W-1', custom_fields: { card: OLD_VALUE } },
      after: { plate: 'W-2', custom_fields: { card: NEW_VALUE } },
      diff: {
        plate: { before: 'W-1', after: 'W-2' },
        custom_fields: {
          before: { card: OLD_VALUE },
          after: { card: NEW_VALUE },
        },
      },
    });
    const imported = await insert('VEHICLE', {
      after: { model: 'Golf', custom_fields: { card: OLD_VALUE } },
    });
    // Chains the seeded rows, so the migration has to re-chain them.
    await checkChain();
    const hashOf = async (id: string) =>
      (await suite.prisma.auditLog.findFirstOrThrow({ where: { id } })).hash;
    const untouchedHash = await hashOf(untouched.id);

    const migration = readFileSync(MIGRATION, 'utf8');
    await suite.basePrisma.$executeRawUnsafe(migration);
    // A second run finds nothing to change and adds no maintenance row.
    await suite.basePrisma.$executeRawUnsafe(migration);

    const rows = await allAuditRows();
    expectNoValue(rows);
    expect(rows.find((entry) => entry.id === vehicle.id)).toMatchObject({
      before: { plate: 'W-1', custom_fields: OMITTED },
      after: { plate: 'W-2', custom_fields: OMITTED },
      diff: {
        plate: { before: 'W-1', after: 'W-2' },
        custom_fields: { before: OMITTED, after: OMITTED },
      },
    });
    expect(rows.find((entry) => entry.id === imported.id)).toMatchObject({
      before: null,
      after: { model: 'Golf', custom_fields: OMITTED },
      diff: null,
    });
    expect(await hashOf(untouched.id)).toBe(untouchedHash);
    const maintenance = rows.filter(
      (entry) => entry.source === 'AUDIT_HISTORY_REDACTION',
    );
    expect(maintenance).toHaveLength(1);
    expect(maintenance[0].after).toMatchObject({ changedRows: 2 });
    expect((await checkChain()).body.status).toBe('OK');

    // The post-rollout run: a row the old revision wrote after the first run is cleaned and re-chained too.
    await insert('Vehicle', { after: { custom_fields: { card: NEW_VALUE } } });
    await suite.basePrisma.$executeRawUnsafe(migration);

    expectNoValue(await allAuditRows());
    expect(
      (await allAuditRows()).filter(
        (entry) => entry.source === 'AUDIT_HISTORY_REDACTION',
      ),
    ).toHaveLength(2);
    expect((await checkChain()).body.status).toBe('OK');
  });

  it('WHEN the chain was tampered with before THEN the migration removes the values but keeps the break visible', async () => {
    const seeded = await suite.prisma.auditLog.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        entity_type: 'Vehicle',
        entity_id: 'vehicle-1',
        action: 'UPDATE',
        actor_type: 'USER',
        after: { custom_fields: { card: OLD_VALUE } },
      },
    });
    await checkChain();
    await suite.basePrisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('acp.allow_purge', 'on', true)`;
      await tx.$executeRaw`UPDATE "audit_logs" SET "source" = 'tampered' WHERE "id" = ${seeded.id}`;
    });

    await suite.basePrisma.$executeRawUnsafe(readFileSync(MIGRATION, 'utf8'));

    expectNoValue(await allAuditRows());
    expect((await checkChain()).body.status).toBe('BROKEN');
  });

  it('WHEN head rows were deleted and newer rows are pending THEN the migration does not re-chain and keeps the evidence', async () => {
    const tenantId = suite.tenant.tenantId;
    const insert = (name: string, ageSeconds: number) =>
      suite.prisma.auditLog.create({
        data: {
          tenant_id: tenantId,
          entity_type: 'Vehicle',
          entity_id: name,
          action: 'UPDATE',
          actor_type: 'USER',
          occurred_at: new Date(Date.now() - ageSeconds * 1000),
          after: { custom_fields: { card: OLD_VALUE } },
        },
      });
    await insert('checked-1', 60);
    await insert('checked-2', 50);
    await checkChain();
    const storedCheck = () =>
      suite.prisma.auditIntegrityCheck.findFirstOrThrow({
        where: { tenant_id: tenantId },
      });
    const before = await storedCheck();
    await suite.basePrisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('acp.allow_purge', 'on', true)`;
      await tx.$executeRaw`DELETE FROM "audit_logs" WHERE "tenant_id" = ${tenantId} AND "chain_index" = ${before.verified_index}`;
    });
    // At least as many pending rows as deleted ones: chained, they reach the stored head position again.
    await insert('pending-1', 40);
    await insert('pending-2', 30);

    await suite.basePrisma.$executeRawUnsafe(readFileSync(MIGRATION, 'utf8'));

    expectNoValue(await allAuditRows());
    expect(
      (await allAuditRows()).filter(
        (entry) => entry.source === 'AUDIT_HISTORY_REDACTION',
      ),
    ).toEqual([]);
    expect((await storedCheck()).verified_hash).toBe(before.verified_hash);
    expect((await checkChain()).body.status).toBe('BROKEN');
  });
});
