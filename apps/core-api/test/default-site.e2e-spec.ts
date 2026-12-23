/** AUT-4345: reading never creates a company or site; settings come from a marked default site. */
import { INestApplication } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import {
  findAutoCreatedCompanies,
  removeAutoCreatedCompany,
} from '../scripts/auto-created-companies.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
  seedTestEmployee,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Default site (e2e, AUT-4345)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  /** Unscoped client, as the cleanup script uses it. */
  const system = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });
  let authService: AuthService;
  const tenantIds: string[] = [];

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    authService = app.get(AuthService);
  });

  afterAll(async () => {
    for (const tenantId of tenantIds) {
      await cleanupTestTenantGraph(prisma, tenantId);
    }
    await system.$disconnect();
    await teardownTestApp(app);
  });

  async function newTenant(prefix: string) {
    const tenant = await createTestTenant(prisma, prefix);
    tenantIds.push(tenant.tenantId);
    return tenant;
  }

  const inTenant = <T>(tenant: TestTenantResult, fn: () => Promise<T>) =>
    runWithTenantContext(tenant.tenantId, fn);

  async function counts(tenantId: string) {
    const where = { where: { tenant_id: tenantId } };
    return {
      legalEntities: await system.legalEntity.count(where),
      sites: await system.site.count(where),
    };
  }

  /** Removes the company and site every test tenant starts with. */
  async function dropFoundation(tenantId: string) {
    const where = { where: { tenant_id: tenantId } };
    await system.siteMembership.deleteMany(where);
    await system.user.updateMany({
      where: { active_tenant_id: tenantId },
      data: { active_site_id: null },
    });
    await system.storageLocation.deleteMany(where);
    await system.workshopOpeningHour.deleteMany(where);
    await system.site.deleteMany(where);
    await system.legalEntity.deleteMany(where);
  }

  async function newEmployee(tenant: TestTenantResult) {
    return inTenant(tenant, () =>
      seedTestEmployee(prisma, {
        tenantId: tenant.tenantId,
        name: 'Mechanic AUT-4345',
        role: 'MECHANIC',
      }),
    );
  }

  const bearer = (tenant: TestTenantResult) =>
    `Bearer ${createTestAuthToken(authService, tenant)}`;

  /** Every read the ticket names: employee details, employee list, clock. */
  async function readEmployee(tenant: TestTenantResult, employeeId: string) {
    const auth = bearer(tenant);
    const server = app.getHttpServer();
    await request(server)
      .get(`/api/hr/employees/${employeeId}/work-schedule`)
      .set('Authorization', auth)
      .expect(200);
    await request(server)
      .get('/api/employees')
      .set('Authorization', auth)
      .expect(200);
    await request(server)
      .get(`/api/hr/attendance/${employeeId}/clock`)
      .set('Authorization', auth)
      .expect(200);
  }

  async function makeGerman(tenantId: string) {
    await system.legalEntity.updateMany({
      where: { tenant_id: tenantId },
      data: { country_iso: 'DE' },
    });
    await system.site.updateMany({
      where: { tenant_id: tenantId },
      data: {
        code: 'HH',
        timezone: 'Europe/Berlin',
        holiday_country_iso: 'DE',
      },
    });
  }

  it('German tenant with own site codes: reads create no company or site', async () => {
    const tenant = await newTenant('aut4345-de');
    await makeGerman(tenant.tenantId);
    const employee = await newEmployee(tenant);

    await readEmployee(tenant, employee.id);

    await expect(counts(tenant.tenantId)).resolves.toEqual({
      legalEntities: 1,
      sites: 1,
    });
  });

  it('tenant without any site: reads create no company or site', async () => {
    const tenant = await newTenant('aut4345-empty');
    await dropFoundation(tenant.tenantId);
    const employee = await newEmployee(tenant);

    await readEmployee(tenant, employee.id);

    await expect(counts(tenant.tenantId)).resolves.toEqual({
      legalEntities: 0,
      sites: 0,
    });
  });

  it('German tenant with a company and no site: reading adds no Austrian one', async () => {
    const tenant = await newTenant('aut4345-de-empty');
    await dropFoundation(tenant.tenantId);
    await system.legalEntity.create({
      data: { tenant_id: tenant.tenantId, name: 'Own GmbH', country_iso: 'DE' },
    });
    const employee = await newEmployee(tenant);

    await readEmployee(tenant, employee.id);

    await expect(
      system.legalEntity.findMany({
        where: { tenant_id: tenant.tenantId },
        select: { country_iso: true },
      }),
    ).resolves.toEqual([{ country_iso: 'DE' }]);
    await expect(counts(tenant.tenantId)).resolves.toMatchObject({ sites: 0 });
  });

  it('marks only the first site of a tenant as default', async () => {
    const tenant = await newTenant('aut4345-mark');
    await dropFoundation(tenant.tenantId);
    const entity = await system.legalEntity.create({
      data: { tenant_id: tenant.tenantId, name: 'Own GmbH', country_iso: 'DE' },
    });

    for (const code of ['HH', 'B']) {
      await request(app.getHttpServer())
        .post('/api/sites')
        .set('Authorization', bearer(tenant))
        .send({ legalEntityId: entity.id, code, name: code })
        .expect(201);
    }

    await expect(
      system.site.findMany({
        where: { tenant_id: tenant.tenantId },
        orderBy: { createdAt: 'asc' },
        select: { code: true, is_default: true },
      }),
    ).resolves.toEqual([
      { code: 'HH', is_default: true },
      { code: 'B', is_default: false },
    ]);
  });

  it('two first sites created in parallel: exactly one is marked', async () => {
    const tenant = await newTenant('aut4345-parallel');
    await dropFoundation(tenant.tenantId);
    // Two companies, so the per-company row lock does not serialize them.
    const entities = await Promise.all(
      ['Nord GmbH', 'Sued GmbH'].map((name) =>
        system.legalEntity.create({
          data: { tenant_id: tenant.tenantId, name, country_iso: 'DE' },
        }),
      ),
    );

    await Promise.all(
      entities.map((entity, index) =>
        request(app.getHttpServer())
          .post('/api/sites')
          .set('Authorization', bearer(tenant))
          .send({ legalEntityId: entity.id, code: `S${index}`, name: 'Site' })
          .expect(201),
      ),
    );

    await expect(
      system.site.count({
        where: { tenant_id: tenant.tenantId, is_default: true },
      }),
    ).resolves.toBe(1);
  });

  it('a further site leaves an unmarked older one as the default', async () => {
    const tenant = await newTenant('aut4345-unmarked');
    const own = await system.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
    });

    await request(app.getHttpServer())
      .post('/api/sites')
      .set('Authorization', bearer(tenant))
      .send({ legalEntityId: own.id, code: 'NEW', name: 'New' })
      .expect(201);

    await expect(
      system.site.count({
        where: { tenant_id: tenant.tenantId, is_default: true },
      }),
    ).resolves.toBe(0);
  });

  describe('companies created by mistake', () => {
    /** The pre-fix damage: a second, Austrian company with the site MAIN. */
    async function damagedTenant(prefix: string) {
      const tenant = await newTenant(prefix);
      await makeGerman(tenant.tenantId);
      const own = await system.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId },
      });
      await system.legalEntity.update({
        where: { id: own.id },
        data: { name: 'Own GmbH' },
      });
      const { name } = await system.tenant.findUniqueOrThrow({
        where: { id: tenant.tenantId },
        select: { name: true },
      });
      const copy = await system.legalEntity.create({
        data: { tenant_id: tenant.tenantId, name, country_iso: 'AT' },
      });
      const site = await system.site.create({
        data: {
          tenant_id: tenant.tenantId,
          legal_entity_id: copy.id,
          code: 'MAIN',
          name,
        },
      });
      await system.storageLocation.createMany({
        data: [
          { code: 'TRANSIT', type: 'in_transit' as const, is_system: true },
          { code: 'LOT', type: 'vehicle_lot' as const, is_system: false },
        ].map((location) => ({
          ...location,
          tenant_id: tenant.tenantId,
          site_id: site.id,
          name: location.code,
        })),
      });
      const found = (await findAutoCreatedCompanies(system)).filter(
        (company) => company.tenantId === tenant.tenantId,
      );
      expect(found).toHaveLength(1);
      return { tenant, company: found[0] };
    }

    it('finds and removes an unused one and keeps the real company', async () => {
      const { tenant, company } = await damagedTenant('aut4345-cleanup');
      expect(company.blockers).toEqual([]);

      await removeAutoCreatedCompany(system, company.legalEntityId);

      await expect(counts(tenant.tenantId)).resolves.toEqual({
        legalEntities: 1,
        sites: 1,
      });
    });

    it('keeps one that is in use and names what uses it', async () => {
      const { tenant, company } = await damagedTenant('aut4345-in-use');
      await system.bay.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: company.siteId,
          name: 'Bay 1',
        },
      });

      await expect(
        removeAutoCreatedCompany(system, company.legalEntityId),
      ).rejects.toThrow('bays: 1');
      await expect(counts(tenant.tenantId)).resolves.toEqual({
        legalEntities: 2,
        sites: 2,
      });
    });

    it('refuses a company that is not an automatic one', async () => {
      const tenant = await newTenant('aut4345-real');
      const real = await system.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId },
      });

      await expect(removeAutoCreatedCompany(system, real.id)).rejects.toThrow(
        'not an automatically created company',
      );
    });
  });
});
