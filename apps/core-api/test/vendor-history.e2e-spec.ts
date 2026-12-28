import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { VENDOR_TEMPLATE } from '../src/import/import.templates.js';
import { uploadVendorDryRun } from './helpers/vendor-import-upload.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

const IBAN = 'AT611904300234573201';
const IBAN_MASKED = 'AT61************3201';

type Entry = {
  action: string;
  actorName: string | null;
  actorEmail: string | null;
  changes: {
    field: string;
    hasValues: boolean;
    oldValue: string | null;
    newValue: string | null;
  }[];
};

/** AUT-3726: who created, changed and deleted a vendor. */
describe('Vendor history (AUT-3726 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let owner: string;
  let accounting: string;
  let tech: string;

  const server = () => request(app.getHttpServer());
  const create = async (payload: Record<string, unknown>) =>
    (
      await server()
        .post('/api/vendors')
        .set('Authorization', owner)
        .send(payload)
        .expect(201)
    ).body as { id: string };
  const history = async (id: string, auth = owner) =>
    (
      await server()
        .get(`/api/vendors/${id}/bank-history`)
        .set('Authorization', auth)
        .expect(200)
    ).body as Entry[];
  const auditRows = (id: string) =>
    prisma.auditLog.findMany({
      where: {
        tenant_id: tenant.tenantId,
        entity_type: 'Vendor',
        entity_id: id,
      },
      orderBy: { occurred_at: 'asc' },
    });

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
    tenant = await createTestTenant(basePrisma, 'aut3726');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    owner = `Bearer ${createTestAuthToken(authService, tenant)}`;
    accounting = await createMemberBearer(
      basePrisma,
      authService,
      tenant,
      'ACCOUNTING',
    );
    tech = await createMemberBearer(basePrisma, authService, tenant, 'TECH');
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  it('logs the creation with the masked first IBAN and names the person', async () => {
    const { id } = await create({ name: 'History Vendor', iban: IBAN });

    const rows = await auditRows(id);
    expect(rows.map((row) => row.action)).toEqual(['CREATE']);
    expect(JSON.stringify(rows)).not.toContain(IBAN);
    expect(JSON.stringify(rows)).not.toContain('History Vendor');

    const entries = await history(id, accounting);
    expect(entries).toHaveLength(1);
    expect(entries[0].action).toBe('CREATE');
    expect(entries[0].actorEmail).toContain('@');
    expect(entries[0].changes).toEqual([
      {
        field: 'iban',
        hasValues: true,
        oldValue: null,
        newValue: IBAN_MASKED,
      },
    ]);
  });

  it('lists later changes of terms, address and numbers', async () => {
    const { id } = await create({ name: 'Change Vendor' });
    await server()
      .put(`/api/vendors/${id}`)
      .set('Authorization', owner)
      .send({
        paymentTermDays: 30,
        addressStreet: 'Ringstraße 1',
        accountNumber: '70001',
      })
      .expect(200);

    const entries = await history(id);
    expect(entries.map((entry) => entry.action)).toEqual(['UPDATE', 'CREATE']);
    expect(entries[0].changes).toEqual([
      {
        field: 'accountNumber',
        hasValues: true,
        oldValue: null,
        newValue: '70001',
      },
      {
        field: 'paymentTermDays',
        hasValues: true,
        oldValue: null,
        newValue: '30',
      },
      { field: 'address', hasValues: false, oldValue: null, newValue: null },
    ]);
    expect(JSON.stringify(await auditRows(id))).not.toContain('Ringstra');
  });

  const importVendors = async (rows: Record<string, string>[]) => {
    const fields = VENDOR_TEMPLATE.fields;
    const jobId = await uploadVendorDryRun(
      app,
      owner,
      Object.fromEntries(fields.map((f) => [f.key, f.label_de])),
      fields.map((f) => f.label_de),
      rows.map((row) => fields.map((f) => row[f.key] ?? '')),
    );
    await server()
      .post(`/api/imports/${jobId}/apply`)
      .set('Authorization', owner)
      .send({})
      .expect(202);
  };

  it('shows the first IBAN set by an import, for a new and an existing vendor', async () => {
    const { id } = await create({
      name: 'Import Existing',
      accountNumber: 'IMP-1',
    });

    await importVendors([
      { name: 'Import Existing', account_number: 'IMP-1', iban: IBAN },
      { name: 'Import New', iban: IBAN },
    ]);
    const added = await prisma.vendor.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, name: 'Import New' },
    });

    for (const [vendorId, action] of [
      [id, 'UPDATE'],
      [added.id, 'CREATE'],
    ]) {
      const entries = await history(vendorId);
      const withIban = entries.filter((entry) =>
        entry.changes.some((change) => change.field === 'iban'),
      );
      expect(withIban).toHaveLength(1);
      expect(withIban[0].action).toBe(action);
      expect(withIban[0].changes).toContainEqual({
        field: 'iban',
        hasValues: true,
        oldValue: null,
        newValue: IBAN_MASKED,
      });
      expect(JSON.stringify(await auditRows(vendorId))).not.toContain(IBAN);
    }
  });

  it('logs the deletion', async () => {
    const { id } = await create({ name: 'Delete Vendor' });
    await server()
      .delete(`/api/vendors/${id}`)
      .set('Authorization', owner)
      .expect(200);

    expect((await auditRows(id)).map((row) => row.action)).toEqual([
      'CREATE',
      'DELETE',
    ]);
  });

  it('shows an empty history for a vendor without any audit row', async () => {
    const vendor = await prisma.vendor.create({
      data: { tenant_id: tenant.tenantId, name: 'Old Vendor' },
    });
    expect(await history(vendor.id)).toEqual([]);
  });

  it('answers 403 to a role without vendor read access', async () => {
    const { id } = await create({ name: 'Guard Vendor' });
    await server()
      .get(`/api/vendors/${id}/bank-history`)
      .set('Authorization', tech)
      .expect(403);
  });
});
