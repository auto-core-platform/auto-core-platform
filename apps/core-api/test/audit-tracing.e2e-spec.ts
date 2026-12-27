import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, NotFoundException } from '@nestjs/common';
import { jest } from '@jest/globals';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SystemPrismaService } from '../src/prisma/system-prisma.service.js';
import { AuthService } from '../src/auth/auth.service.js';
import { LogLevelService } from '../src/common/logging/log-level.service.js';
import { getVehicleMediaPurgeStorage } from '../src/vehicle-stock/vehicle-media/vehicle-media-purge.registry.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  cleanupTestTenantGraph,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AUDIT_ANCHOR_STORE,
  AuditAnchorExistsError,
  LocalAuditAnchorStore,
} from '../src/audit/audit-anchor.store.js';
import { teardownTestApp } from './test-lifecycle.js';
import { AuditLogAction, TenantMemberRole } from '@prisma/client';
import { AUDIT_OMITTED_MARKER } from '../src/audit/audit-field-policy.js';
import type { UserRecord } from 'firebase-admin/auth';
import { getFirebaseAdminAuth } from '../src/auth/firebase-admin.js';
import { stubFirebaseAdminAuthForCustomClaimsE2e } from './helpers/firebase-auth-e2e-mocks.js';

describe('Audit Tracing and Governance (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let authService: AuthService;
  let logLevelService: LogLevelService;

  let tenantA: string;
  let tenantB: string;
  let tenantARef: TestTenantResult;
  let authHeaderA: string;
  let authHeaderB: string;
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let systemPrisma: SystemPrismaService;
  let demoAccessRequestId: string | undefined;
  let anchorRoot: string;
  let anchorStore: LocalAuditAnchorStore;

  /** A DEMO session needs a landing demo sign-in grant to authenticate at all. */
  async function grantDemoSignIn(): Promise<void> {
    const demoUser = await systemPrisma.user.findFirstOrThrow({
      where: { memberships: { some: { tenant_id: tenantA, role: 'DEMO' } } },
      select: { id: true, email: true },
    });
    const accessRequest = await systemPrisma.landingDemoAccessRequest.create({
      data: {
        email: demoUser.email,
        name: 'Audit Demo Viewer',
        betrieb: 'E2E',
        consent_recorded_at: new Date(),
      },
      select: { id: true },
    });
    demoAccessRequestId = accessRequest.id;
    await systemPrisma.landingDemoSignInGrant.create({
      data: {
        access_request_id: accessRequest.id,
        user_id: demoUser.id,
        expires_at: new Date(Date.now() + 60 * 60 * 1000),
      },
    });
  }

  beforeAll(async () => {
    anchorRoot = await mkdtemp(join(tmpdir(), 'audit-anchor-e2e-'));
    anchorStore = new LocalAuditAnchorStore(anchorRoot, 'audit-anchors');
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(AUDIT_ANCHOR_STORE)
      .useValue(anchorStore)
      .compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();

    prisma = app.get<PrismaService>(PrismaService);
    systemPrisma = app.get(SystemPrismaService);
    authService = app.get<AuthService>(AuthService);
    logLevelService = app.get<LogLevelService>(LogLevelService);

    const tenantResA = await createTestTenant(prisma, 'audit-tenant-a');
    const tenantResB = await createTestTenant(prisma, 'audit-tenant-b');

    tenantA = tenantResA.tenantId;
    tenantB = tenantResB.tenantId;
    tenantARef = tenantResA;

    prismaA = createTenantAwarePrisma(prisma, tenantA);
    prismaB = createTenantAwarePrisma(prisma, tenantB);

    authHeaderA = `Bearer ${createTestAuthToken(authService, tenantResA)}`;
    authHeaderB = `Bearer ${createTestAuthToken(authService, tenantResB)}`;
  });

  afterAll(async () => {
    if (demoAccessRequestId) {
      await systemPrisma.landingDemoSignInGrant.deleteMany({
        where: { access_request_id: demoAccessRequestId },
      });
      await systemPrisma.landingDemoAccessRequest.deleteMany({
        where: { id: demoAccessRequestId },
      });
    }
    await cleanupTestTenantGraph(prisma, tenantA);
    await cleanupTestTenantGraph(prisma, tenantB);
    await teardownTestApp(app, prisma);
    await rm(anchorRoot, { recursive: true, force: true });
  });

  it('1. Updating a tenant master record creates one AuditLog row with before/after/diff snapshots', async () => {
    // 1. Create a customer in tenant A
    const createRes = await request(app.getHttpServer())
      .post('/customers')
      .set('Authorization', authHeaderA)
      .send({
        first_name: 'InitialFirst',
        last_name: 'InitialLast',
        email: `audit-test-${Date.now()}@example.com`,
      })
      .expect(201);

    const customerId = createRes.body.id;
    expect(customerId).toBeDefined();

    // 2. Update the customer
    const updateRes = await request(app.getHttpServer())
      .patch(`/customers/${customerId}`)
      .set('Authorization', authHeaderA)
      .send({
        first_name: 'UpdatedFirst',
      })
      .expect(200);

    expect(updateRes.body.first_name).toBe('UpdatedFirst');

    // 3. Inspect audit log via prisma directly in tenant A
    const auditLogs = await prismaA.auditLog.findMany({
      where: {
        entity_type: 'Customer',
        entity_id: customerId,
        action: AuditLogAction.UPDATE,
      },
    });

    expect(auditLogs).toHaveLength(1);
    const log = auditLogs[0];
    expect(log.tenant_id).toBe(tenantA);
    expect(log.action).toBe(AuditLogAction.UPDATE);
    expect((log.before as Record<string, unknown>)?.first_name).toBe(
      AUDIT_OMITTED_MARKER,
    );
    expect((log.after as Record<string, unknown>)?.first_name).toBe(
      AUDIT_OMITTED_MARKER,
    );
    expect(log.changed_fields).toContain('first_name');
    // AUT-2665: customer personal fields are stored as a marker, never a value.
    expect(JSON.stringify(log)).not.toContain('InitialFirst');
  });

  it('2. Deleting a policy-allowed entity creates an AuditLog row with before snapshot and after = null', async () => {
    // 1. Create a customer to be deleted
    const customer = await prismaA.customer.create({
      data: {
        tenant_id: tenantA,
        first_name: 'DeleteMe',
        last_name: 'Testing',
        email: `deleteme-${Date.now()}@example.com`,
      },
    });

    // 2. Delete the customer
    await request(app.getHttpServer())
      .delete(`/customers/${customer.id}`)
      .set('Authorization', authHeaderA)
      .expect(200);

    // 3. Verify delete audit log entry
    const deleteAuditLogs = await prismaA.auditLog.findMany({
      where: {
        entity_type: 'Customer',
        entity_id: customer.id,
        action: AuditLogAction.DELETE,
      },
    });

    expect(deleteAuditLogs).toHaveLength(1);
    const deleteLog = deleteAuditLogs[0];
    expect(deleteLog.tenant_id).toBe(tenantA);
    expect(deleteLog.action).toBe(AuditLogAction.DELETE);
    expect((deleteLog.before as Record<string, unknown>)?.first_name).toBe(
      AUDIT_OMITTED_MARKER,
    );
    expect(deleteLog.after).toBeNull();
  });

  it('3. Cross-tenant user cannot see another tenant audit logs via GET /api/audit-logs', async () => {
    // Tenant A creates an update
    const customerA = await prismaA.customer.create({
      data: {
        tenant_id: tenantA,
        first_name: 'TenantACustomer',
        last_name: 'Owner',
        email: `tenanta-${Date.now()}@example.com`,
      },
    });

    await prismaA.customer.update({
      where: { id: customerA.id },
      data: { first_name: 'TenantACustomerUpdated' },
    });

    // Tenant B queries audit logs
    const resB = await request(app.getHttpServer())
      .get('/audit-logs')
      .set('Authorization', authHeaderB)
      .expect(200);

    expect(resB.body.data).toBeDefined();
    const tenantBIds = resB.body.data.map(
      (item: { entityId: string }) => item.entityId,
    );
    expect(tenantBIds).not.toContain(customerA.id);

    // Tenant A queries audit logs
    const resA = await request(app.getHttpServer())
      .get('/audit-logs')
      .set('Authorization', authHeaderA)
      .expect(200);

    expect(resA.body.data).toBeDefined();
    const tenantAIds = resA.body.data.map(
      (item: { entityId: string }) => item.entityId,
    );
    expect(tenantAIds).toContain(customerA.id);
  });

  it('4. Audit capture coexists with InventoryTransaction ledger operations', async () => {
    // 1. Create a catalog item and storage location
    const item = await prismaA.catalogItem.create({
      data: {
        tenant_id: tenantA,
        sku: `AUDIT-INV-${Date.now()}`,
        name: 'Audit Inventory Part',
        cost_price: 25,
        retail_price: 50,
      },
    });

    const siteId = await resolveTestMainSiteId(prisma, tenantA);
    const location = await prismaA.storageLocation.create({
      data: {
        tenant_id: tenantA,
        name: 'Main Shelf',
        code: `LOC-${Date.now()}`,
        type: 'warehouse',
        site_id: siteId,
      },
    });

    // 2. Perform an inventory transaction
    const initialTx = await prismaA.inventoryTransaction.create({
      data: {
        tenant_id: tenantA,
        item_id: item.id,
        site_id: siteId,
        location_id: location.id,
        quantity: 10,
        type: 'INITIAL_BALANCE',
      },
    });

    expect(initialTx.id).toBeDefined();

    // 3. Update the catalog item name
    await prismaA.catalogItem.update({
      where: { id: item.id },
      data: { name: 'Audit Inventory Part Renamed' },
    });

    // 4. Verify both InventoryTransaction and AuditLog exist independently
    const transactions = await prismaA.inventoryTransaction.findMany({
      where: { item_id: item.id },
    });
    expect(transactions).toHaveLength(1);
    expect(Number(transactions[0].quantity)).toBe(10);

    const itemAuditLogs = await prismaA.auditLog.findMany({
      where: {
        entity_type: 'CatalogItem',
        entity_id: item.id,
        action: AuditLogAction.UPDATE,
      },
    });
    expect(itemAuditLogs).toHaveLength(1);
    expect(itemAuditLogs[0].changed_fields).toContain('name');
  });

  it('5. Batch updateMany creates individual audit records per mutated row', async () => {
    const uniqueSuffix = Date.now().toString();
    const c1 = await prismaA.customer.create({
      data: {
        tenant_id: tenantA,
        first_name: `Batch1_${uniqueSuffix}`,
        last_name: 'BatchTest',
        email: `batch1-${uniqueSuffix}@example.com`,
      },
    });
    const c2 = await prismaA.customer.create({
      data: {
        tenant_id: tenantA,
        first_name: `Batch2_${uniqueSuffix}`,
        last_name: 'BatchTest',
        email: `batch2-${uniqueSuffix}@example.com`,
      },
    });

    const updateBatch = await prismaA.customer.updateMany({
      where: {
        id: { in: [c1.id, c2.id] },
        last_name: 'BatchTest',
      },
      data: {
        last_name: 'BatchTestUpdated',
      },
    });

    expect(updateBatch.count).toBe(2);

    const c1Logs = await prismaA.auditLog.findMany({
      where: {
        entity_type: 'Customer',
        entity_id: c1.id,
        action: AuditLogAction.UPDATE,
      },
    });
    const c2Logs = await prismaA.auditLog.findMany({
      where: {
        entity_type: 'Customer',
        entity_id: c2.id,
        action: AuditLogAction.UPDATE,
      },
    });

    expect(c1Logs.length).toBeGreaterThanOrEqual(1);
    expect(c2Logs.length).toBeGreaterThanOrEqual(1);
    expect(c1Logs[0].changed_fields).toContain('last_name');
    expect(c2Logs[0].changed_fields).toContain('last_name');
  });

  it('6. Audit capture remains active regardless of operational LOG_LEVEL changes', async () => {
    // 1. Temporarily change operational log level to warn
    logLevelService.setLogLevel({
      level: 'warn',
      durationMinutes: 10,
      actorId: 'system',
    });

    // 2. Perform a mutation
    const customer = await prismaA.customer.create({
      data: {
        tenant_id: tenantA,
        first_name: 'LogLevelCustomer',
        last_name: 'Test',
        email: `loglevel-${Date.now()}@example.com`,
      },
    });

    await prismaA.customer.update({
      where: { id: customer.id },
      data: { first_name: 'LogLevelCustomerModified' },
    });

    // 3. Verify audit log was recorded even when operational logging is in warn mode
    const logs = await prismaA.auditLog.findMany({
      where: {
        entity_type: 'Customer',
        entity_id: customer.id,
        action: AuditLogAction.UPDATE,
      },
    });

    expect(logs).toHaveLength(1);
    expect((logs[0].after as Record<string, unknown>)?.first_name).toBe(
      AUDIT_OMITTED_MARKER,
    );

    // Revert log level
    logLevelService.resetLogLevel();
  });

  // AUT-910: GET /api/audit-logs is restricted to OWNER/ADMIN, aligned with the MCP audit tools.
  // Test 9 and the DEMO row of test 10 fail against code without the restriction.
  it('7. ADMIN reads GET /api/audit-logs with 200 and the tenant entries', async () => {
    const customer = await prismaA.customer.create({
      data: {
        tenant_id: tenantA,
        first_name: 'AdminReader',
        last_name: 'RoleMatrix',
        email: `admin-reader-${Date.now()}@example.com`,
      },
    });
    await request(app.getHttpServer())
      .patch(`/customers/${customer.id}`)
      .set('Authorization', authHeaderA)
      .send({ first_name: 'AdminReaderUpdated' })
      .expect(200);

    const res = await request(app.getHttpServer())
      .get('/audit-logs')
      .set('Authorization', authHeaderA)
      .expect(200);

    const entityIds = res.body.data.map(
      (entry: { entityId: string }) => entry.entityId,
    );
    expect(entityIds).toContain(customer.id);
  });

  it('8. OWNER reads GET /api/audit-logs with 200', async () => {
    const ownerBearer = await createMemberBearer(
      prisma,
      authService,
      tenantARef,
      'OWNER',
    );

    await request(app.getHttpServer())
      .get('/audit-logs')
      .set('Authorization', ownerBearer)
      .expect(200);
  });

  it('9. SALES member is refused GET /api/audit-logs with 403', async () => {
    const salesBearer = await createMemberBearer(
      prisma,
      authService,
      tenantARef,
      'SALES',
    );

    await request(app.getHttpServer())
      .get('/audit-logs')
      .set('Authorization', salesBearer)
      .expect(403);
  });

  it.each(['DEMO', 'TECH'] as const)(
    '10. %s member is refused GET /api/audit-logs with 403',
    async (role) => {
      const bearer = await createMemberBearer(
        prisma,
        authService,
        tenantARef,
        role,
      );

      // Without a sign-in grant a DEMO session is rejected at authentication (401)
      // and never reaches the role check under test.
      if (role === 'DEMO') {
        await grantDemoSignIn();
      }

      await request(app.getHttpServer())
        .get('/audit-logs')
        .set('Authorization', bearer)
        .expect(403);
    },
  );

  describe('AUT-2669: actor data minimisation', () => {
    it('writes actor_user_id and no actor_email on a new row, and lists the actor name resolved at read time', async () => {
      const email = `actor-min-${Date.now()}@example.com`;
      await systemPrisma.user.update({
        where: { email: tenantARef.email },
        data: { firstName: 'Audit', lastName: 'Tester' },
      });
      const created = await request(app.getHttpServer())
        .post('/customers')
        .set('Authorization', authHeaderA)
        .send({ first_name: 'Minimised', last_name: 'Actor', email })
        .expect(201);
      await request(app.getHttpServer())
        .patch(`/customers/${created.body.id}`)
        .set('Authorization', authHeaderA)
        .send({ first_name: 'MinimisedUpdated' })
        .expect(200);

      const rows = await prismaA.auditLog.findMany({
        where: { entity_type: 'Customer', entity_id: created.body.id },
      });
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row.actor_user_id).toBeTruthy();
        expect(row.actor_email).toBeNull();
      }

      const res = await request(app.getHttpServer())
        .get('/audit-logs')
        .query({ entityId: created.body.id })
        .set('Authorization', authHeaderA)
        .expect(200);
      expect(res.body.data.length).toBeGreaterThan(0);
      for (const entry of res.body.data as Record<string, unknown>[]) {
        expect(entry).not.toHaveProperty('actorEmail');
        expect(entry.actorUserId).toBeTruthy();
        expect(entry.actorName).toBe('Audit Tester');
      }
    });

    it('keeps actor_email off every audit row of a customer after the GDPR erasure', async () => {
      const created = await request(app.getHttpServer())
        .post('/customers')
        .set('Authorization', authHeaderA)
        .send({
          first_name: 'ErasedPerson',
          last_name: 'Minimised',
          email: `erase-min-${Date.now()}@example.com`,
        })
        .expect(201);
      await request(app.getHttpServer())
        .post(`/customers/${created.body.id}/erase`)
        .set('Authorization', authHeaderA)
        .expect((res) => {
          expect(res.status).toBeLessThan(300);
        });

      const rows = await prismaA.auditLog.findMany({
        where: { entity_type: 'Customer', entity_id: created.body.id },
      });
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((row) => row.actor_email === null)).toBe(true);
    });
  });

  describe('AUT-2668: external anchor of the chain head', () => {
    const runCheck = (authHeader: string) =>
      request(app.getHttpServer())
        .post('/audit-logs/integrity/check')
        .set('Authorization', authHeader)
        .expect(200);

    const seed = async (authHeader: string) => {
      const created = await request(app.getHttpServer())
        .post('/customers')
        .set('Authorization', authHeader)
        .send({
          first_name: 'Anchor',
          last_name: 'Probe',
          email: `anchor-${Date.now()}@example.com`,
        })
        .expect(201);
      await request(app.getHttpServer())
        .patch(`/customers/${created.body.id}`)
        .set('Authorization', authHeader)
        .send({ first_name: 'AnchorUpdated' })
        .expect(200);
    };

    /** Edits one entry and recomputes every hash behind it, as someone with database access would. */
    const tamperAndRechain = async (tenantId: string, chainIndex: number) => {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('acp.allow_purge', 'on', true)`;
        await tx.$executeRaw`UPDATE audit_logs SET entity_id = 'rewritten' WHERE tenant_id = ${tenantId} AND chain_index = ${chainIndex}`;
        const rows = await tx.$queryRaw<
          { id: string; prev_hash: string | null }[]
        >`
          SELECT id, prev_hash FROM audit_logs
          WHERE tenant_id = ${tenantId} AND chain_index >= ${chainIndex} ORDER BY chain_index`;
        let prev = rows[0]?.prev_hash ?? null;
        for (const row of rows) {
          await tx.$executeRaw`UPDATE audit_logs SET prev_hash = ${prev} WHERE id = ${row.id}`;
          const [updated] = await tx.$queryRaw<{ hash: string }[]>`
            UPDATE audit_logs a SET hash = audit_logs_compute_hash(a) WHERE id = ${row.id} RETURNING a.hash`;
          prev = updated?.hash ?? null;
        }
      });
      await prisma.$executeRaw`UPDATE audit_integrity_checks SET full_checked_at = now() - interval '2 days' WHERE tenant_id = ${tenantId}`;
    };

    it('reports OK against the anchor written by the check, and a rechained chain as a deviation', async () => {
      const fresh = await createTestTenant(prisma, 'audit-anchor');
      const header = `Bearer ${createTestAuthToken(authService, fresh)}`;
      try {
        await seed(header);
        await seed(header);
        await seed(header);
        const first = await runCheck(header);
        expect(first.body).toMatchObject({ status: 'OK', anchorStatus: 'OK' });
        expect(first.body.checkedEntries).toBeGreaterThanOrEqual(2);
        const anchor = await anchorStore.latest(fresh.tenantId);
        expect(anchor?.chainIndex).toBe(first.body.checkedEntries);

        const again = await request(app.getHttpServer())
          .get('/audit-logs/integrity')
          .set('Authorization', header)
          .expect(200);
        expect(again.body).toMatchObject({ status: 'OK', anchorStatus: 'OK' });

        await tamperAndRechain(fresh.tenantId, 1);
        const rewritten = await runCheck(header);
        expect(rewritten.body).toMatchObject({
          status: 'OK',
          anchorStatus: 'MISMATCH',
        });
        expect(await anchorStore.latest(fresh.tenantId)).toEqual(anchor);
      } finally {
        await cleanupTestTenantGraph(prisma, fresh.tenantId);
      }
    });

    it('never lets the application overwrite an existing anchor', async () => {
      const fresh = await createTestTenant(prisma, 'audit-anchor-fixed');
      const header = `Bearer ${createTestAuthToken(authService, fresh)}`;
      try {
        await seed(header);
        await runCheck(header);
        const anchor = await anchorStore.latest(fresh.tenantId);
        if (!anchor) throw new Error('expected an anchor');

        await expect(
          anchorStore.append({ ...anchor, hash: 'forged' }),
        ).rejects.toBeInstanceOf(AuditAnchorExistsError);
        expect(await anchorStore.latest(fresh.tenantId)).toEqual(anchor);
      } finally {
        await cleanupTestTenantGraph(prisma, fresh.tenantId);
      }
    });
  });

  describe('AUT-2197: append-only and hash chain', () => {
    const runCheck = (authHeader: string) =>
      request(app.getHttpServer())
        .post('/audit-logs/integrity/check')
        .set('Authorization', authHeader)
        .expect(200);

    const tamperEntry = async (tenantId: string, id: string) => {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('acp.allow_purge', 'on', true)`;
        await tx.$executeRaw`UPDATE audit_logs SET entity_id = 'tampered' WHERE id = ${id} AND tenant_id = ${tenantId}`;
      });
    };

    const forceFullCheckDue = async (tenantId: string) => {
      await prisma.$executeRaw`UPDATE audit_integrity_checks SET full_checked_at = now() - interval '2 days' WHERE tenant_id = ${tenantId}`;
    };

    const seedEntries = async (authHeader: string, count: number) => {
      for (let i = 0; i < count; i += 1) {
        const created = await request(app.getHttpServer())
          .post('/customers')
          .set('Authorization', authHeader)
          .send({
            first_name: `Chain${i}`,
            last_name: 'Integrity',
            email: `chain-${i}-${Date.now()}@example.com`,
          })
          .expect(201);
        await request(app.getHttpServer())
          .patch(`/customers/${created.body.id}`)
          .set('Authorization', authHeader)
          .send({ first_name: `Chain${i}Updated` })
          .expect(200);
      }
    };

    it('rejects UPDATE and DELETE on audit_logs outside the purge flag', async () => {
      await seedEntries(authHeaderA, 1);
      const entry = await prismaA.auditLog.findFirstOrThrow({
        where: { tenant_id: tenantA },
      });

      await expect(
        prisma.$executeRaw`UPDATE audit_logs SET entity_id = 'x' WHERE id = ${entry.id}`,
      ).rejects.toThrow(/append-only/);
      await expect(
        prisma.$executeRaw`DELETE FROM audit_logs WHERE id = ${entry.id}`,
      ).rejects.toThrow(/append-only/);
      await expect(
        prismaA.auditLog.update({
          where: { id: entry.id },
          data: { source: 'x' },
        }),
      ).rejects.toThrow(/append-only/);
    });

    it('chains every entry to the previous hash of its tenant when the job runs', async () => {
      await seedEntries(authHeaderA, 2);
      await runCheck(authHeaderA);
      const rows = await prismaA.auditLog.findMany({
        where: { tenant_id: tenantA },
        orderBy: { chain_index: 'asc' },
      });

      expect(rows.length).toBeGreaterThanOrEqual(2);
      expect(rows[0]?.prev_hash).toBeNull();
      rows.forEach((row, i) => {
        expect(row.hash).toMatch(/^[0-9a-f]{64}$/);
        expect(row.chain_index).toBe(i + 1);
        if (i > 0) expect(row.prev_hash).toBe(rows[i - 1]?.hash);
      });
    });

    it('reads UNCHECKED without writing, then OK with entry count and retention for ADMIN', async () => {
      const fresh = await createTestTenant(prisma, 'audit-integrity-fresh');
      const header = `Bearer ${createTestAuthToken(authService, fresh)}`;
      try {
        const before = await request(app.getHttpServer())
          .get('/audit-logs/integrity')
          .set('Authorization', header)
          .expect(200);
        expect(before.body).toMatchObject({
          status: 'UNCHECKED',
          checkedAt: null,
          retentionYears: 7,
        });
        expect(
          await prisma.$queryRaw`SELECT 1 FROM audit_integrity_checks WHERE tenant_id = ${fresh.tenantId}`,
        ).toHaveLength(0);

        await seedEntries(header, 1);
        const run = await runCheck(header);
        const stored = await request(app.getHttpServer())
          .get('/audit-logs/integrity')
          .set('Authorization', header)
          .expect(200);
        const count = await createTenantAwarePrisma(
          prisma,
          fresh.tenantId,
        ).auditLog.count({ where: { tenant_id: fresh.tenantId } });

        expect(run.body).toMatchObject({
          status: 'OK',
          checkedEntries: count,
          firstBrokenIndex: null,
        });
        expect(stored.body).toEqual(run.body);
      } finally {
        await cleanupTestTenantGraph(prisma, fresh.tenantId);
      }
    });

    it('detects a manual change and keeps other tenants unaffected', async () => {
      await seedEntries(authHeaderB, 3);
      await runCheck(authHeaderB);
      const rows = await prismaB.auditLog.findMany({
        where: { tenant_id: tenantB },
        orderBy: { chain_index: 'asc' },
      });
      const target = rows[1];
      if (!target) throw new Error('expected a chained entry');
      await tamperEntry(tenantB, target.id);
      await forceFullCheckDue(tenantB);

      const broken = await runCheck(authHeaderB);
      expect(broken.body).toMatchObject({
        status: 'BROKEN',
        firstBrokenIndex: target.chain_index,
        checkedEntries: 1,
      });

      await seedEntries(authHeaderA, 1);
      const other = await runCheck(authHeaderA);
      expect(other.body.status).toBe('OK');
    });

    it('verifies incrementally: a later check does not re-walk entries verified before, a due full check does', async () => {
      const fresh = await createTestTenant(prisma, 'audit-integrity-incr');
      const header = `Bearer ${createTestAuthToken(authService, fresh)}`;
      try {
        await seedEntries(header, 2);
        await runCheck(header);
        const rows = await createTenantAwarePrisma(
          prisma,
          fresh.tenantId,
        ).auditLog.findMany({
          where: { tenant_id: fresh.tenantId },
          orderBy: { chain_index: 'asc' },
        });
        const verified = rows[0];
        if (!verified) throw new Error('expected a verified entry');
        await tamperEntry(fresh.tenantId, verified.id);

        const incremental = await runCheck(header);
        expect(incremental.body.status).toBe('OK');

        await forceFullCheckDue(fresh.tenantId);
        const full = await runCheck(header);
        expect(full.body).toMatchObject({
          status: 'BROKEN',
          firstBrokenIndex: verified.chain_index,
        });
      } finally {
        await cleanupTestTenantGraph(prisma, fresh.tenantId);
      }
    });

    it('lets a Serializable transaction commit while another audited write of the tenant commits meanwhile', async () => {
      const raw = (n: string) =>
        prisma.$executeRaw`INSERT INTO audit_logs (id, tenant_id, entity_type, entity_id, action, actor_type)
          VALUES (${`ser-${n}-${Date.now()}`}, ${tenantA}, 'Probe', ${n}, 'CREATE', 'SYSTEM')`;

      await prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT count(*) FROM audit_logs WHERE tenant_id = ${tenantA}`;
          await tx.$executeRaw`INSERT INTO audit_logs (id, tenant_id, entity_type, entity_id, action, actor_type)
            VALUES (${`ser-tx-${Date.now()}`}, ${tenantA}, 'Probe', 'tx', 'CREATE', 'SYSTEM')`;
          await raw('concurrent');
          await runCheck(authHeaderA);
        },
        { isolationLevel: 'Serializable' },
      );

      const res = await runCheck(authHeaderA);
      expect(res.body.status).toBe('OK');
    });

    it('refuses ACCOUNTING with 403 on both integrity endpoints', async () => {
      const accountingBearer = await createMemberBearer(
        prisma,
        authService,
        tenantARef,
        'ACCOUNTING',
      );

      await request(app.getHttpServer())
        .get('/audit-logs/integrity')
        .set('Authorization', accountingBearer)
        .expect(403);
      await request(app.getHttpServer())
        .post('/audit-logs/integrity/check')
        .set('Authorization', accountingBearer)
        .expect(403);
    });
  });

  it('11. AUT-1009: Brand upsert that creates a row writes a CREATE AuditLog entry', async () => {
    const brandName = `AuditUpsertBrand-${Date.now()}`;
    const brand = await prismaA.brand.upsert({
      where: {
        tenant_id_name: {
          tenant_id: tenantA,
          name: brandName,
        },
      },
      update: { isVehicleMake: true },
      create: {
        tenant_id: tenantA,
        name: brandName,
        normalized_name: brandName.toLowerCase(),
        isVehicleMake: true,
      },
    });

    const logs = await prismaA.auditLog.findMany({
      where: {
        entity_type: 'Brand',
        entity_id: String(brand.id),
        action: AuditLogAction.CREATE,
      },
    });

    expect(logs).toHaveLength(1);
    expect(logs[0].before).toBeNull();
    expect((logs[0].after as Record<string, unknown>)?.name).toBe(brandName);
  });

  it('12. AUT-1009: failing audit insert outside a transaction rolls back the business write in Postgres', async () => {
    const customer = await prismaA.customer.create({
      data: {
        tenant_id: tenantA,
        first_name: 'BeforeRollback',
        last_name: 'Atomicity',
        email: `rollback-${Date.now()}@example.com`,
      },
    });

    const triggerName = 'trg_aut1009_fail_audit_insert';
    const functionName = 'fn_aut1009_fail_audit_insert';
    const safeCustomerId = customer.id.replace(/'/g, "''");

    await prisma.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION ${functionName}()
      RETURNS TRIGGER AS $$
      BEGIN
        IF NEW.entity_id = '${safeCustomerId}' THEN
          RAISE EXCEPTION 'Simulated audit insert failure (AUT-1009)';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
    `);
    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER ${triggerName}
      BEFORE INSERT ON audit_logs
      FOR EACH ROW
      EXECUTE FUNCTION ${functionName}();
    `);

    try {
      await expect(
        prismaA.customer.update({
          where: { id: customer.id },
          data: { first_name: 'AfterRollback' },
        }),
      ).rejects.toThrow('Simulated audit insert failure (AUT-1009)');

      const persisted = await prismaA.customer.findFirstOrThrow({
        where: { id: customer.id, tenant_id: tenantA },
      });
      expect(persisted.first_name).toBe('BeforeRollback');

      const logs = await prismaA.auditLog.findMany({
        where: {
          entity_type: 'Customer',
          entity_id: customer.id,
          action: AuditLogAction.UPDATE,
        },
      });
      expect(logs).toHaveLength(0);
    } finally {
      await prisma.$executeRawUnsafe(
        `DROP TRIGGER IF EXISTS ${triggerName} ON audit_logs;`,
      );
      await prisma.$executeRawUnsafe(
        `DROP FUNCTION IF EXISTS ${functionName}();`,
      );
    }
  });

  it('13. AUT-1009: cross-tenant update is rejected and updateMany cannot mutate another tenant row', async () => {
    const customerB = await prismaB.customer.create({
      data: {
        tenant_id: tenantB,
        first_name: 'TenantBProtected',
        last_name: 'Customer',
        email: `tenantb-${Date.now()}@example.com`,
      },
    });

    await expect(
      prismaA.customer.update({
        where: { id: customerB.id },
        data: { first_name: 'CrossTenantOverwrite' },
      }),
    ).rejects.toThrow(NotFoundException);

    const updateManyRes = await prismaA.customer.updateMany({
      where: { id: customerB.id, tenant_id: tenantB },
      data: { first_name: 'CrossTenantOverwrite' },
    });
    expect(updateManyRes.count).toBe(0);

    const unchanged = await prismaB.customer.findFirstOrThrow({
      where: { id: customerB.id, tenant_id: tenantB },
    });
    expect(unchanged.first_name).toBe('TenantBProtected');

    const auditLogs = await prismaB.auditLog.findMany({
      where: {
        entity_type: 'Customer',
        entity_id: customerB.id,
        action: AuditLogAction.UPDATE,
      },
    });
    expect(auditLogs).toHaveLength(0);
  });

  it('14. AUT-1009: standalone vehicle delete still schedules media purge after audit transaction commits', async () => {
    const storage = getVehicleMediaPurgeStorage();
    expect(storage).toBeDefined();
    if (!storage) {
      throw new Error('Expected vehicle media purge storage to be registered');
    }
    const purgeSpy = jest
      .spyOn(storage, 'deleteVehicleMediaPrefix')
      .mockResolvedValue(undefined);

    try {
      const ts = Date.now();
      const vehicle = await prismaA.vehicle.create({
        data: {
          tenant_id: tenantA,
          vin: `AUT1009VIN${ts}`,
          plate: `A1009-${ts}`,
          make: 'Audi',
          model: 'A4',
          year: 2022,
        },
      });

      await prismaA.vehicle.delete({
        where: { id: vehicle.id },
      });

      expect(purgeSpy).toHaveBeenCalledWith({
        tenantId: tenantA,
        vehicleId: vehicle.id,
      });

      const deleteLogs = await prismaA.auditLog.findMany({
        where: {
          entity_type: 'Vehicle',
          entity_id: vehicle.id,
          action: AuditLogAction.DELETE,
        },
      });
      expect(deleteLogs).toHaveLength(1);
    } finally {
      purgeSpy.mockRestore();
    }
  });

  async function oneMembershipUpdateAudit(entityId: string) {
    const logs = await prismaA.auditLog.findMany({
      where: {
        entity_type: 'TenantMember',
        entity_id: entityId,
        action: AuditLogAction.UPDATE,
      },
    });
    expect(logs).toHaveLength(1);
    const log = logs[0];
    expect(log.tenant_id).toBe(tenantA);
    return log;
  }

  async function seedTenantMember(role: TenantMemberRole, isActive: boolean) {
    const stamp = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const user = await prisma.user.create({
      data: {
        firebaseUid: `e2e-aut1010-${stamp}`,
        email: `aut1010-${stamp}@example.com`,
        memberships: {
          create: {
            tenant_id: tenantA,
            role,
            is_active: isActive,
          },
        },
      },
      include: { memberships: true },
    });
    const membership = user.memberships[0];
    if (!membership) {
      throw new Error('Expected the seeded membership to exist.');
    }
    return { user, membership };
  }

  it('AUT-1648: removing a member writes one DELETE audit entry with actor and previous state, visible to tenant A only', async () => {
    stubFirebaseAdminAuthForCustomClaimsE2e();
    const { membership } = await seedTenantMember(TenantMemberRole.TECH, true);

    await request(app.getHttpServer())
      .delete(`/tenant-members/${membership.id}`)
      .set('Authorization', authHeaderA)
      .expect(204);

    expect(
      await prismaA.tenantMember.findFirst({ where: { id: membership.id } }),
    ).toBeNull();

    const logs = await prismaA.auditLog.findMany({
      where: {
        entity_type: 'TenantMember',
        entity_id: membership.id,
        action: AuditLogAction.DELETE,
      },
    });
    expect(logs).toHaveLength(1);
    const log = logs[0];
    expect(log.tenant_id).toBe(tenantA);
    expect(log.actor_user_id).toBe(tenantARef.firebaseUid);
    expect(log.actor_role).toBe('ADMIN');
    expect(log.actor_email).toBeNull();
    expect(log.after).toBeNull();
    expect(log.before).toMatchObject({
      id: membership.id,
      tenant_id: tenantA,
      user_id: membership.user_id,
      role: TenantMemberRole.TECH,
      is_active: true,
    });

    const listA = await request(app.getHttpServer())
      .get('/audit-logs')
      .set('Authorization', authHeaderA)
      .expect(200);
    expect(
      listA.body.data.map((item: { entityId: string }) => item.entityId),
    ).toContain(membership.id);

    const foreignLogs = await prismaB.auditLog.findMany({
      where: { entity_type: 'TenantMember', entity_id: membership.id },
    });
    expect(foreignLogs).toHaveLength(0);
  });

  it('AUT-1010: an admin role change writes one audit entry and tenant B sees none', async () => {
    stubFirebaseAdminAuthForCustomClaimsE2e();
    const { membership } = await seedTenantMember(TenantMemberRole.TECH, true);

    await request(app.getHttpServer())
      .patch(`/tenant-members/${membership.id}`)
      .set('Authorization', authHeaderA)
      .send({ role: TenantMemberRole.SALES })
      .expect(200);

    const log = await oneMembershipUpdateAudit(membership.id);
    const persisted = await prismaA.tenantMember.findFirstOrThrow({
      where: { id: membership.id, tenant_id: tenantA },
    });
    expect(log.after).toEqual({
      id: persisted.id,
      tenant_id: persisted.tenant_id,
      user_id: persisted.user_id,
      role: persisted.role,
      is_active: persisted.is_active,
      scope_epoch: persisted.scope_epoch.toString(),
      demo_access_expires_at: persisted.demo_access_expires_at
        ? persisted.demo_access_expires_at.toISOString()
        : null,
      demo_cleanup_disabled_at: AUDIT_OMITTED_MARKER,
      is_owner: persisted.is_owner,
      is_demo: persisted.is_demo,
      authorization_version: persisted.authorization_version,
      can_collect_payment: persisted.can_collect_payment,
      can_approve_dunning: persisted.can_approve_dunning,
      createdAt: persisted.createdAt.toISOString(),
      updatedAt: persisted.updatedAt.toISOString(),
    });
    expect(log.actor_user_id).toBe(tenantARef.firebaseUid);
    expect(log.actor_role).toBe('ADMIN');
    expect(log.actor_email).toBeNull();
    expect((log.before as { role?: string }).role).toBe(TenantMemberRole.TECH);
    expect((log.after as { role?: string }).role).toBe(TenantMemberRole.SALES);
    expect(
      (log.diff as { role?: { before: string; after: string } }).role,
    ).toEqual({
      before: TenantMemberRole.TECH,
      after: TenantMemberRole.SALES,
    });

    const foreignLogs = await prismaB.auditLog.findMany({
      where: {
        entity_type: 'TenantMember',
        entity_id: membership.id,
      },
    });
    expect(foreignLogs).toHaveLength(0);

    const resB = await request(app.getHttpServer())
      .get('/audit-logs')
      .set('Authorization', authHeaderB)
      .expect(200);
    const tenantBIds = resB.body.data.map(
      (item: { entityId: string }) => item.entityId,
    );
    expect(tenantBIds).not.toContain(membership.id);
  });

  it('AUT-1010: deactivating a member writes one audit entry with is_active true to false', async () => {
    stubFirebaseAdminAuthForCustomClaimsE2e();
    const { membership } = await seedTenantMember(TenantMemberRole.TECH, true);

    await request(app.getHttpServer())
      .patch(`/tenant-members/${membership.id}`)
      .set('Authorization', authHeaderA)
      .send({ isActive: false })
      .expect(200);

    const log = await oneMembershipUpdateAudit(membership.id);
    expect((log.before as { is_active?: boolean }).is_active).toBe(true);
    expect((log.after as { is_active?: boolean }).is_active).toBe(false);
    expect(
      (log.diff as { is_active?: { before: boolean; after: boolean } })
        .is_active,
    ).toEqual({ before: true, after: false });
  });

  it('AUT-2604: re-inviting an open invitation answers 409 INVITATION_PENDING with the member id', async () => {
    stubFirebaseAdminAuthForCustomClaimsE2e();
    const { user, membership } = await seedTenantMember(
      TenantMemberRole.TECH,
      true,
    );
    const firebaseAuth = getFirebaseAdminAuth();
    jest.spyOn(firebaseAuth, 'getUser').mockResolvedValue({
      uid: user.firebaseUid,
      customClaims: {},
      metadata: {},
    } as unknown as UserRecord);

    const res = await request(app.getHttpServer())
      .post('/tenant-members/invite')
      .set('Authorization', authHeaderA)
      .send({ email: user.email, role: TenantMemberRole.ADMIN })
      .expect(409);

    expect(res.body.code).toBe('INVITATION_PENDING');
    // This app has no global filter: the raw exception body carries the field at top level.
    expect(res.body.memberId).toBe(membership.id);
  });

  it('AUT-3222: inviting an inactive member with another role answers 409 and writes nothing', async () => {
    stubFirebaseAdminAuthForCustomClaimsE2e();
    const { user, membership } = await seedTenantMember(
      TenantMemberRole.TECH,
      false,
    );
    const firebaseAuth = getFirebaseAdminAuth();
    jest.spyOn(firebaseAuth, 'getUserByEmail').mockResolvedValue({
      uid: user.firebaseUid,
      email: user.email,
      emailVerified: true,
    } as UserRecord);
    // AUT-2604: a member who has signed in is re-invited; an open invitation answers 409 instead.
    jest.spyOn(firebaseAuth, 'getUser').mockResolvedValue({
      uid: user.firebaseUid,
      customClaims: {},
      metadata: { lastSignInTime: 'Mon, 01 Jun 2026 10:00:00 GMT' },
    } as unknown as UserRecord);

    await request(app.getHttpServer())
      .post('/tenant-members/invite')
      .set('Authorization', authHeaderA)
      .send({ email: user.email, role: TenantMemberRole.ADMIN })
      .expect(409);

    expect(
      await prismaA.tenantMember.findFirstOrThrow({
        where: { id: membership.id },
      }),
    ).toMatchObject({ role: TenantMemberRole.TECH, is_active: false });
    expect(
      await prismaA.auditLog.findMany({
        where: { entity_type: 'TenantMember', entity_id: membership.id },
      }),
    ).toHaveLength(0);
  });
});
