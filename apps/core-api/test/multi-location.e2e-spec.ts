import {
  INestApplication,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { LocationService } from '../src/inventory/location.service.js';
import { SiteService } from '../src/site/site.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
describe('Multi-Location guards (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let authService: AuthService;
  let locationService: LocationService;
  let siteService: SiteService;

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
    locationService = app.get<LocationService>(LocationService);
    siteService = app.get<SiteService>(SiteService);
  });

  beforeEach(async () => {
    // Fresh tenants per test with the standard MAIN-site foundation.
    tenantA = await createTestTenant(prisma, 'aut252-ta');
    tenantB = await createTestTenant(prisma, 'aut252-tb');
  });

  afterEach(async () => {
    await cleanupTestTenantGraph(prisma, tenantA.tenantId).catch(
      () => undefined,
    );
    await cleanupTestTenantGraph(prisma, tenantB.tenantId).catch(
      () => undefined,
    );
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  async function mainSite(tenantId: string) {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
    return tenantPrisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId, code: 'MAIN' },
    });
  }

  async function transitLocation(tenantId: string, siteId: string) {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
    return tenantPrisma.storageLocation.findFirstOrThrow({
      where: { tenant_id: tenantId, site_id: siteId, type: 'in_transit' },
    });
  }

  async function lotLocation(tenantId: string, siteId: string) {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
    return tenantPrisma.storageLocation.findFirstOrThrow({
      where: { tenant_id: tenantId, site_id: siteId, type: 'vehicle_lot' },
    });
  }

  describe('cross-tenant composite FKs', () => {
    it('rejects a Site pointing at another tenant’s legal entity', async () => {
      const siteA = await mainSite(tenantA.tenantId);
      const tenantBPrisma = createTenantAwarePrisma(prisma, tenantB.tenantId);
      const legalEntityB = await tenantBPrisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenantB.tenantId },
      });

      const tenantAPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
      const attempt = tenantAPrisma.site.create({
        data: {
          tenant_id: tenantA.tenantId,
          legal_entity_id: legalEntityB.id,
          code: 'X-LEAK',
          name: 'Leak Site',
          timezone: 'Europe/Vienna',
          slot_minutes: 30,
          holiday_country_iso: 'AT',
          is_active: true,
        },
      });

      await expect(attempt).rejects.toMatchObject({ code: 'P2003' });
      expect(siteA.id).toBeDefined();
    });

    it('rejects a SiteMembership for a user with no TenantMember (composite FK)', async () => {
      const siteA = await mainSite(tenantA.tenantId);
      const tenantBPrisma = createTenantAwarePrisma(prisma, tenantB.tenantId);
      const userB = await tenantBPrisma.user.findFirstOrThrow({
        where: { email: tenantB.email },
      });

      const tenantAPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
      const attempt = tenantAPrisma.siteMembership.create({
        data: {
          tenant_id: tenantA.tenantId,
          user_id: userB.id,
          site_id: siteA.id,
          is_active: true,
        },
      });

      await expect(attempt).rejects.toMatchObject({ code: 'P2003' });
    });

    it('rejects User.active_site_id pointing at another tenant’s site', async () => {
      const siteB = await mainSite(tenantB.tenantId);
      const tenantAPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
      const userA = await tenantAPrisma.user.findFirstOrThrow({
        where: { email: tenantA.email },
      });

      const attempt = prisma.user.update({
        where: { id: userA.id },
        data: {
          active_tenant_id: tenantA.tenantId,
          active_site_id: siteB.id,
        },
      });

      await expect(attempt).rejects.toMatchObject({ code: 'P2003' });
    });

    it('rejects a child location whose parent belongs to another site', async () => {
      const siteA = await mainSite(tenantA.tenantId);
      const siteB = await mainSite(tenantB.tenantId);
      const tenantBPrisma = createTenantAwarePrisma(prisma, tenantB.tenantId);

      const binInB = await tenantBPrisma.storageLocation.create({
        data: {
          tenant_id: tenantB.tenantId,
          site_id: siteB.id,
          code: 'BIN-LEAK',
          name: 'Bin in B',
          type: 'bin',
        },
      });

      const tenantAPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
      const attempt = tenantAPrisma.storageLocation.create({
        data: {
          tenant_id: tenantA.tenantId,
          site_id: siteA.id,
          code: 'BIN-LEAK-CHILD',
          name: 'Child under other site',
          type: 'bin',
          parent_id: binInB.id,
        },
      });

      await expect(attempt).rejects.toMatchObject({ code: 'P2003' });
    });

    it('rejects stock and ledger rows whose site does not own the location', async () => {
      const siteA = await mainSite(tenantA.tenantId);
      const tenantAPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
      const legalEntity = await tenantAPrisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenantA.tenantId },
      });
      const siteB = await tenantAPrisma.site.create({
        data: {
          tenant_id: tenantA.tenantId,
          legal_entity_id: legalEntity.id,
          code: 'SECOND',
          name: 'Second site',
          timezone: 'Europe/Vienna',
          slot_minutes: 30,
          holiday_country_iso: 'AT',
          is_active: true,
        },
      });
      const locationB = await tenantAPrisma.storageLocation.create({
        data: {
          tenant_id: tenantA.tenantId,
          site_id: siteB.id,
          code: 'B-BIN',
          name: 'Second site bin',
          type: 'bin',
        },
      });
      const item = await tenantAPrisma.catalogItem.create({
        data: {
          tenant_id: tenantA.tenantId,
          sku: 'SITE-MISMATCH',
          name: 'Site mismatch item',
          cost_price: 1,
          retail_price: 2,
        },
      });

      await expect(
        tenantAPrisma.inventoryStock.create({
          data: {
            tenant_id: tenantA.tenantId,
            site_id: siteA.id,
            catalog_item_id: item.id,
            location_id: locationB.id,
            quantity_on_hand: 1,
          },
        }),
      ).rejects.toMatchObject({ code: 'P2003' });

      await expect(
        tenantAPrisma.inventoryTransaction.create({
          data: {
            tenant_id: tenantA.tenantId,
            site_id: siteA.id,
            item_id: item.id,
            location_id: locationB.id,
            quantity: 1,
            type: 'INITIAL_BALANCE',
          },
        }),
      ).rejects.toMatchObject({ code: 'P2003' });
    });
  });

  describe('system-location delete guards', () => {
    it('LocationService.remove rejects the system in_transit location', async () => {
      const siteA = await mainSite(tenantA.tenantId);
      const transit = await transitLocation(tenantA.tenantId, siteA.id);

      await expect(
        runWithTenantContext(
          tenantA.tenantId,
          () => locationService.remove(transit.id),
          { userId: tenantA.firebaseUid, activeSiteId: siteA.id },
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('blocks lot soft-delete while a non-SOLD dealer vehicle is parked there', async () => {
      const siteA = await mainSite(tenantA.tenantId);
      const lot = await lotLocation(tenantA.tenantId, siteA.id);
      const tenantAPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);

      await tenantAPrisma.vehicle.create({
        data: {
          tenant_id: tenantA.tenantId,
          make: 'VW',
          model: 'Golf',
          year: 2020,
          inventory_role: 'USED',
          stock_status: 'IN_STOCK',
          site_id: siteA.id,
          location_id: lot.id,
        },
      });

      await expect(
        runWithTenantContext(
          tenantA.tenantId,
          () => locationService.remove(lot.id),
          { userId: tenantA.firebaseUid, activeSiteId: siteA.id },
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('lets a lot soft-delete proceed once the vehicle is SOLD', async () => {
      const siteA = await mainSite(tenantA.tenantId);
      const lot = await lotLocation(tenantA.tenantId, siteA.id);
      const tenantAPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);

      await tenantAPrisma.vehicle.create({
        data: {
          tenant_id: tenantA.tenantId,
          make: 'VW',
          model: 'Golf',
          year: 2020,
          inventory_role: 'USED',
          stock_status: 'SOLD',
          site_id: siteA.id,
          location_id: lot.id,
        },
      });

      const result = await runWithTenantContext(
        tenantA.tenantId,
        () => locationService.remove(lot.id),
        { userId: tenantA.firebaseUid, activeSiteId: siteA.id },
      );
      expect(result.deletedAt).not.toBeNull();
    });
  });

  describe('site deactivation guards', () => {
    it('blocks deactivation while a parked dealer vehicle is on the site lot', async () => {
      const siteA = await mainSite(tenantA.tenantId);
      const lot = await lotLocation(tenantA.tenantId, siteA.id);
      const tenantAPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);

      await tenantAPrisma.vehicle.create({
        data: {
          tenant_id: tenantA.tenantId,
          make: 'BMW',
          model: '320i',
          year: 2021,
          inventory_role: 'NEW',
          stock_status: 'IN_PREP',
          site_id: siteA.id,
          location_id: lot.id,
        },
      });

      await expect(
        runWithTenantContext(tenantA.tenantId, () =>
          siteService.guardSiteDeactivation(tenantA.tenantId, siteA.id),
        ),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('allows deactivation for a clean site', async () => {
      const siteA = await mainSite(tenantA.tenantId);
      await expect(
        runWithTenantContext(tenantA.tenantId, () =>
          siteService.guardSiteDeactivation(tenantA.tenantId, siteA.id),
        ),
      ).resolves.toBeUndefined();
    });
  });

  describe('HTTP read authorization (P1-2 rulings 12/53)', () => {
    it('GET /api/legal-entities includes inactive rows by default for OWNER/ADMIN', async () => {
      const tenantAPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
      const legalEntity = await tenantAPrisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenantA.tenantId },
      });
      await tenantAPrisma.legalEntity.update({
        where: { id: legalEntity.id },
        data: { is_active: false },
      });

      const authHeader = `Bearer ${createTestAuthToken(authService, tenantA)}`;
      const res = await request(app.getHttpServer())
        .get('/legal-entities')
        .set('Authorization', authHeader)
        .expect(200);

      expect(
        res.body.some((le: { id: string }) => le.id === legalEntity.id),
      ).toBe(true);
    });

    it('GET /api/legal-entities forbids non-admins', async () => {
      const tenantAPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
      const salesFirebaseUid = `e2e-sales-http-${tenantA.tenantId}`;
      const salesUser = await tenantAPrisma.user.create({
        data: {
          firebaseUid: salesFirebaseUid,
          email: `sales-http-${tenantA.tenantId}@example.com`,
          active_tenant_id: tenantA.tenantId,
          active_site_id: null,
          memberships: {
            create: {
              tenant_id: tenantA.tenantId,
              role: 'SALES',
              is_active: true,
            },
          },
        },
      });

      const authHeader = `Bearer ${createTestAuthToken(authService, {
        ...tenantA,
        firebaseUid: salesFirebaseUid,
        email: salesUser.email,
      })}`;
      await request(app.getHttpServer())
        .get('/legal-entities')
        .set('Authorization', authHeader)
        .expect(403);
    });

    it('GET /api/sites?includeInactive=true forbids non-admins', async () => {
      const tenantAPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
      const salesFirebaseUid = `e2e-sales-http2-${tenantA.tenantId}`;
      const salesUser = await tenantAPrisma.user.create({
        data: {
          firebaseUid: salesFirebaseUid,
          email: `sales-http2-${tenantA.tenantId}@example.com`,
          active_tenant_id: tenantA.tenantId,
          active_site_id: null,
          memberships: {
            create: {
              tenant_id: tenantA.tenantId,
              role: 'SALES',
              is_active: true,
            },
          },
        },
      });

      const authHeader = `Bearer ${createTestAuthToken(authService, {
        ...tenantA,
        firebaseUid: salesFirebaseUid,
        email: salesUser.email,
      })}`;
      await request(app.getHttpServer())
        .get('/sites?includeInactive=true')
        .set('Authorization', authHeader)
        .expect(403);
    });
  });

  describe('bay site isolation (AUT-255)', () => {
    it('lists and mutates bays only within the active site', async () => {
      const siteA = await mainSite(tenantA.tenantId);
      const tenantAPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
      const legalEntity = await tenantAPrisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenantA.tenantId },
      });
      const siteB = await tenantAPrisma.site.create({
        data: {
          tenant_id: tenantA.tenantId,
          legal_entity_id: legalEntity.id,
          code: 'BAY-SECOND',
          name: 'Bay second site',
          timezone: 'Europe/Vienna',
          slot_minutes: 30,
          holiday_country_iso: 'AT',
          is_active: true,
        },
      });
      const user = await tenantAPrisma.user.findFirstOrThrow({
        where: { email: tenantA.email },
      });
      await tenantAPrisma.siteMembership.create({
        data: {
          tenant_id: tenantA.tenantId,
          user_id: user.id,
          site_id: siteB.id,
          is_active: true,
        },
      });
      const bayA = await tenantAPrisma.bay.create({
        data: {
          tenant_id: tenantA.tenantId,
          site_id: siteA.id,
          name: 'Vienna bay',
          sort_order: 1,
        },
      });
      const bayB = await tenantAPrisma.bay.create({
        data: {
          tenant_id: tenantA.tenantId,
          site_id: siteB.id,
          name: 'Munich bay',
          sort_order: 1,
        },
      });
      const authHeader = `Bearer ${createTestAuthToken(authService, tenantA)}`;

      const viennaList = await request(app.getHttpServer())
        .get('/bays')
        .set('Authorization', authHeader)
        .expect(200);
      expect(viennaList.body.data.map((bay: { id: string }) => bay.id)).toContain(
        bayA.id,
      );
      expect(viennaList.body.data.map((bay: { id: string }) => bay.id)).not.toContain(
        bayB.id,
      );

      await tenantAPrisma.user.update({
        where: { id: user.id },
        data: { active_site_id: siteB.id },
      });

      const munichList = await request(app.getHttpServer())
        .get('/bays')
        .set('Authorization', authHeader)
        .expect(200);
      expect(munichList.body.data.map((bay: { id: string }) => bay.id)).toEqual([
        bayB.id,
      ]);

      const created = await request(app.getHttpServer())
        .post('/bays')
        .set('Authorization', authHeader)
        .send({ name: 'Created in second site' })
        .expect(201);
      const createdBay = await tenantAPrisma.bay.findFirstOrThrow({
        where: { id: created.body.id },
      });
      expect(createdBay.site_id).toBe(siteB.id);

      await request(app.getHttpServer())
        .patch(`/bays/${bayA.id}`)
        .set('Authorization', authHeader)
        .send({ name: 'Cross-site update' })
        .expect(404);
    });
  });

  describe('vehicle-lot tenant-safety (P1-6)', () => {
    it('rejects a Vehicle whose lot belongs to another tenant', async () => {
      const siteB = await mainSite(tenantB.tenantId);
      const lotB = await lotLocation(tenantB.tenantId, siteB.id);
      const tenantAPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);

      const attempt = tenantAPrisma.vehicle.create({
        data: {
          tenant_id: tenantA.tenantId,
          make: 'VW',
          model: 'Golf',
          year: 2020,
          inventory_role: 'USED',
          stock_status: 'IN_STOCK',
          location_id: lotB.id,
        },
      });

      await expect(attempt).rejects.toMatchObject({ code: 'P2003' });
    });
  });

  describe('site deactivation (P1-3)', () => {
    it('PATCH updateSite isActive=false deactivates a site without open work', async () => {
      const siteA = await mainSite(tenantA.tenantId);
      try {
        const updated = await runWithTenantContext(tenantA.tenantId, () =>
          siteService.updateSite(siteA.id, { isActive: false }),
        );
        expect(updated.is_active).toBe(false);
      } finally {
        await runWithTenantContext(tenantA.tenantId, () =>
          siteService.updateSite(siteA.id, { isActive: true }),
        );
      }
    });
  });

  describe('site read authorization (P1-2)', () => {
    it('directory listSites requires at least one active SiteMembership', async () => {
      const tenantAPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
      const noGrantUser = await tenantAPrisma.user.create({
        data: {
          firebaseUid: 'e2e-test-user',
          email: `no-grant-${tenantA.tenantId}@example.com`,
          active_tenant_id: tenantA.tenantId,
          active_site_id: null,
          memberships: {
            create: {
              tenant_id: tenantA.tenantId,
              role: 'ADMIN',
              is_active: true,
            },
          },
        },
        select: { id: true },
      });

      await expect(
        runWithTenantContext(tenantA.tenantId, () => siteService.listSites()),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(noGrantUser.id).toBeDefined();
    });

    it('getSite requires an active site membership even for OWNER/ADMIN', async () => {
      const siteA = await mainSite(tenantA.tenantId);
      const tenantAPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
      const salesUser = await tenantAPrisma.user.create({
        data: {
          firebaseUid: 'e2e-sales-user',
          email: `sales-${tenantA.tenantId}@example.com`,
          active_tenant_id: tenantA.tenantId,
          active_site_id: null,
          memberships: {
            create: {
              tenant_id: tenantA.tenantId,
              role: 'SALES',
              is_active: true,
            },
          },
        },
        select: { id: true },
      });
      const ownerWithoutSite = await tenantAPrisma.user.create({
        data: {
          firebaseUid: 'e2e-owner-no-site',
          email: `owner-nosite-${tenantA.tenantId}@example.com`,
          active_tenant_id: tenantA.tenantId,
          active_site_id: null,
          memberships: {
            create: {
              tenant_id: tenantA.tenantId,
              role: 'OWNER',
              is_active: true,
            },
          },
        },
        select: { id: true },
      });

      // Sales role with no site membership → Forbidden on getSite.
      await expect(
        runWithTenantContext(
          tenantA.tenantId,
          () => siteService.getSite(siteA.id),
          { userId: 'e2e-sales-user', role: 'SALES' },
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      // OWNER role with no site membership → Forbidden on getSite (S23).
      await expect(
        runWithTenantContext(
          tenantA.tenantId,
          () => siteService.getSite(siteA.id),
          { userId: 'e2e-owner-no-site', role: 'OWNER' },
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(salesUser.id).toBeDefined();
      expect(ownerWithoutSite.id).toBeDefined();
    });

    it('getSite allows an active SiteMembership on that site', async () => {
      const siteA = await mainSite(tenantA.tenantId);
      const tenantAPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
      const siteMember = await tenantAPrisma.user.create({
        data: {
          firebaseUid: 'e2e-site-member',
          email: `site-member-${tenantA.tenantId}@example.com`,
          active_tenant_id: tenantA.tenantId,
          active_site_id: null,
          memberships: {
            create: {
              tenant_id: tenantA.tenantId,
              role: 'SALES',
              is_active: true,
            },
          },
        },
        select: { id: true },
      });
      await tenantAPrisma.siteMembership.create({
        data: {
          tenant_id: tenantA.tenantId,
          user_id: siteMember.id,
          site_id: siteA.id,
          is_active: true,
        },
      });

      const result = await runWithTenantContext(
        tenantA.tenantId,
        () => siteService.getSite(siteA.id),
        { userId: 'e2e-site-member', role: 'SALES' },
      );
      expect(result.id).toBe(siteA.id);
    });
  });

  describe('create-to-delete lifecycle (P2-5)', () => {
    it('a pristine site created via createSite can be hard-deleted', async () => {
      const tenantAPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
      const legalEntity = await tenantAPrisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenantA.tenantId },
      });

      const created = await runWithTenantContext(tenantA.tenantId, () =>
        siteService.createSite({
          legalEntityId: legalEntity.id,
          code: 'TEST-SITE',
          name: 'Test Site',
        }),
      );

      const result = await runWithTenantContext(tenantA.tenantId, () =>
        siteService.deleteSite(created.id),
      );
      expect(result).toEqual({ deleted: true });

      const gone = await tenantAPrisma.site.findFirst({
        where: { tenant_id: tenantA.tenantId, id: created.id },
      });
      expect(gone).toBeNull();
    });
  });

  describe('all-inactive resolveDefaultSite regression (P1-8)', () => {
    it('resolveDefaultSiteId fails when the tenant has no active site', async () => {
      const tenantAPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
      await tenantAPrisma.site.updateMany({
        where: { tenant_id: tenantA.tenantId },
        data: { is_active: false },
      });

      await expect(
        runWithTenantContext(tenantA.tenantId, () =>
          siteService.resolveDefaultSiteId(tenantA.tenantId),
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('migration invariants on a migrated tenant', () => {
    it('every tenant has exactly one active MAIN site and one in_transit location', async () => {
      const tenantAPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
      const [sites, transitCount] = await Promise.all([
        tenantAPrisma.site.findMany({
          where: {
            tenant_id: tenantA.tenantId,
            is_active: true,
            code: 'MAIN',
          },
        }),
        tenantAPrisma.storageLocation.count({
          where: {
            tenant_id: tenantA.tenantId,
            type: 'in_transit',
            is_system: true,
          },
        }),
      ]);

      expect(sites).toHaveLength(1);
      expect(transitCount).toBe(1);
    });

    it('the MAIN site has exactly seven opening-hour rows', async () => {
      const tenantAPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
      const siteA = await mainSite(tenantA.tenantId);
      const rows = await tenantAPrisma.workshopOpeningHour.findMany({
        where: { tenant_id: tenantA.tenantId, site_id: siteA.id },
      });

      expect(rows).toHaveLength(7);
      expect(new Set(rows.map((row) => row.weekday)).size).toBe(7);
    });
  });
});
