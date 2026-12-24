/** AUT-4345: finding and removing companies that a read created by mistake. */
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { INestApplication } from '@nestjs/common';
import {
  findAutoCreatedCompanies,
  removeAutoCreatedCompany,
} from '../scripts/auto-created-companies.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Companies created by mistake (e2e, AUT-4345)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const tenantIds: string[] = [];
  /** Unscoped client, as the cleanup script uses it. */
  const system = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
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

  async function counts(tenantId: string) {
    const where = { where: { tenant_id: tenantId } };
    return {
      legalEntities: await system.legalEntity.count(where),
      sites: await system.site.count(where),
    };
  }

  /** The tenant's real company is German and not named like the tenant. */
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
