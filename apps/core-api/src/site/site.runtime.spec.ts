import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { validate } from 'class-validator';
import { UpdateLegalEntityDto } from './dto/site.dto.js';
import {
  adminUser,
  compileSiteServiceModule,
  createSiteServiceTestHarness,
  TENANT_ID,
} from './site.service.spec.support.js';

describe('SiteService behavior', () => {
  let harness: ReturnType<typeof createSiteServiceTestHarness>;
  let service: Awaited<ReturnType<typeof compileSiteServiceModule>>['service'];

  beforeEach(async () => {
    harness = createSiteServiceTestHarness();
    ({ service } = await compileSiteServiceModule(harness));
  });

  it('runtime-validates UpdateLegalEntityDto types', async () => {
    const dto = Object.assign(new UpdateLegalEntityDto(), {
      name: 123,
      isActive: 'false',
    });
    const errors = await validate(dto);
    expect(
      errors.flatMap((error) => Object.keys(error.constraints ?? {})),
    ).toEqual(expect.arrayContaining(['isString', 'isBoolean']));
  });

  describe('createLegalEntity', () => {
    it('creates a legal entity with an AT/DE country', async () => {
      harness.prisma.legalEntity.findFirst.mockResolvedValue(null);
      harness.prisma.legalEntity.create.mockResolvedValue({
        id: 'le-1',
        tenant_id: TENANT_ID,
        name: 'AT GmbH',
        country_iso: 'AT',
      });

      const result = await service.createLegalEntity({
        name: 'AT GmbH',
        countryIso: 'AT',
      });

      expect(harness.prisma.legalEntity.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            tenant_id: TENANT_ID,
            country_iso: 'AT',
            is_active: true,
          }),
        }),
      );
      expect(result.country_iso).toBe('AT');
    });

    it('rejects a non-AT/DE country', async () => {
      await expect(
        service.createLegalEntity({
          name: 'CH GmbH',
          countryIso: 'CH' as never,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects a duplicate name in the same tenant', async () => {
      harness.prisma.legalEntity.findFirst.mockResolvedValue({ id: 'le-1' });
      await expect(
        service.createLegalEntity({ name: 'AT GmbH', countryIso: 'AT' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('forbids non-admins', async () => {
      harness.tenantContext.getAuthenticatedUser.mockReturnValue({
        ...adminUser,
        role: 'SALES',
      });
      await expect(
        service.createLegalEntity({ name: 'AT GmbH', countryIso: 'AT' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('listLegalEntities (role gate lives in PermissionGuard, see decision-matrix.spec)', () => {
    it('includes inactive rows by default', async () => {
      harness.prisma.legalEntity.findMany.mockResolvedValue([
        { id: 'le-active', is_active: true, country_iso: 'AT' },
        { id: 'le-inactive', is_active: false, country_iso: 'DE' },
      ]);

      const result = await service.listLegalEntities();

      expect(result).toHaveLength(2);
      expect(harness.prisma.legalEntity.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: TENANT_ID },
        }),
      );
    });

    it('hides inactive rows when includeInactive=false', async () => {
      harness.prisma.legalEntity.findMany.mockResolvedValue([
        { id: 'le-active', is_active: true, country_iso: 'AT' },
      ]);

      await service.listLegalEntities(false);

      expect(harness.prisma.legalEntity.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ is_active: true }),
        }),
      );
    });
  });

  describe('listSites (directory read authz, rulings 12/53)', () => {
    it('lists the active names-only directory when the user has an active membership grant', async () => {
      harness.prisma.user.findUnique.mockResolvedValue({ id: 'u-relational' });
      harness.prisma.tenantMember.findFirst.mockResolvedValue({ id: 'tm-1' });
      harness.prisma.siteMembership.findFirst.mockResolvedValue({ id: 'sm-1' });
      harness.prisma.site.findMany.mockResolvedValue([
        {
          id: 'site-1',
          code: 'MAIN',
          name: 'Wien',
          legal_entity_id: 'le-1',
          legal_entity: { name: 'AT GmbH' },
        },
      ]);

      const result = await service.listSites();

      expect(result).toEqual([
        {
          id: 'site-1',
          code: 'MAIN',
          name: 'Wien',
          legalEntityId: 'le-1',
          legalEntityName: 'AT GmbH',
        },
      ]);
      expect(harness.prisma.site.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: TENANT_ID, is_active: true },
        }),
      );
    });

    it('forbids the directory when the user has no active TenantMember', async () => {
      harness.prisma.user.findUnique.mockResolvedValue({ id: 'u-relational' });
      harness.prisma.tenantMember.findFirst.mockResolvedValue(null);

      await expect(service.listSites()).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(harness.prisma.site.findMany).not.toHaveBeenCalled();
    });

    it('forbids the directory when the user has no active SiteMembership', async () => {
      harness.prisma.user.findUnique.mockResolvedValue({ id: 'u-relational' });
      harness.prisma.tenantMember.findFirst.mockResolvedValue({ id: 'tm-1' });
      harness.prisma.siteMembership.findFirst.mockResolvedValue(null);

      await expect(service.listSites()).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('includeInactive=true returns full rows and requires OWNER/ADMIN', async () => {
      harness.prisma.site.findMany.mockResolvedValue([
        {
          id: 'site-1',
          is_active: false,
          openingHours: [],
          _count: { memberships: 0, bays: 0, storageLocations: 1 },
        },
      ]);

      const result = await service.listSites(true);

      expect(result).toHaveLength(1);
      expect(harness.prisma.site.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: TENANT_ID },
        }),
      );
    });

    it('includeInactive=true forbids non-admins', async () => {
      harness.tenantContext.getAuthenticatedUser.mockReturnValue({
        ...adminUser,
        role: 'SALES',
      });
      await expect(service.listSites(true)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });
  });

  describe('getSite (read authz, rulings 44/53, S23)', () => {
    it('forbids OWNER/ADMIN without an active membership row', async () => {
      harness.prisma.user.findUnique.mockResolvedValue({ id: 'u-relational' });
      harness.prisma.tenantMember.findFirst.mockResolvedValue({ id: 'tm-1' });
      harness.prisma.siteMembership.findFirst.mockResolvedValue(null);

      await expect(service.getSite('site-1')).rejects.toThrow(
        ForbiddenException,
      );
      expect(harness.prisma.siteMembership.findFirst).toHaveBeenCalled();
    });

    it('allows a user with an active SiteMembership on that site', async () => {
      harness.tenantContext.getAuthenticatedUser.mockReturnValue({
        ...adminUser,
        role: 'SALES',
      });
      harness.prisma.user.findUnique.mockResolvedValue({ id: 'u-relational' });
      harness.prisma.tenantMember.findFirst.mockResolvedValue({ id: 'tm-1' });
      harness.prisma.siteMembership.findFirst.mockResolvedValue({ id: 'sm-1' });
      harness.prisma.site.findFirst.mockResolvedValue({ id: 'site-1' });

      const result = await service.getSite('site-1');
      expect(result.id).toBe('site-1');
    });

    it('forbids a non-admin without membership on that site', async () => {
      harness.tenantContext.getAuthenticatedUser.mockReturnValue({
        ...adminUser,
        role: 'SALES',
      });
      harness.prisma.user.findUnique.mockResolvedValue({ id: 'u-relational' });
      harness.prisma.tenantMember.findFirst.mockResolvedValue({ id: 'tm-1' });
      harness.prisma.siteMembership.findFirst.mockResolvedValue(null);

      await expect(service.getSite('site-1')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });
  });

  describe('getSite response per role (AUT-3396)', () => {
    const BILLING = ['iban', 'bic', 'vat_id', 'tax_number'];

    it.each([
      ['OWNER', true, true],
      ['ADMIN', true, true],
      ['ACCOUNTING', true, false],
      ['SALES', false, false],
      ['DEMO', false, false],
      ['TECH', false, false],
    ])(
      'selects for %s: billing data %s, members %s',
      async (role, billing, members) => {
        harness.tenantContext.getAuthenticatedUser.mockReturnValue({
          ...adminUser,
          role,
        });
        harness.prisma.user.findUnique.mockResolvedValue({ id: 'u-1' });
        harness.prisma.tenantMember.findFirst.mockResolvedValue({ id: 'tm-1' });
        harness.prisma.siteMembership.findFirst.mockResolvedValue({
          id: 'sm-1',
        });
        harness.prisma.site.findFirst.mockResolvedValue({ id: 'site-1' });

        await service.getSite('site-1');

        const [{ where, select, include }] =
          harness.prisma.site.findFirst.mock.calls[0];
        expect(where).toEqual({ id: 'site-1', tenant_id: TENANT_ID });
        expect(include).toBeUndefined();
        const companyFields = Object.keys(select.legal_entity.select);
        expect(companyFields).toContain('name');
        expect(BILLING.filter((key) => companyFields.includes(key))).toEqual(
          billing ? BILLING : [],
        );
        expect(Boolean(select.memberships)).toBe(members);
      },
    );
  });

  describe('createSite', () => {
    const validHours = Array.from({ length: 7 }, (_, index) => ({
      weekday: index + 1,
      isClosed: false,
      openTime: '08:00',
      closeTime: '17:00',
    }));

    it.each([
      ['missing weekday', validHours.slice(0, 6)],
      ['duplicate weekday', [...validHours.slice(0, 6), { ...validHours[0] }]],
    ])('rejects %s schedules', async (_label, openingHours) => {
      harness.prisma.legalEntity.findFirst.mockResolvedValue({
        id: 'le-1',
        is_active: true,
        country_iso: 'AT',
      });
      await expect(
        service.createSite({
          legalEntityId: 'le-1',
          code: 'W',
          name: 'Wien',
          openingHours,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it.each(['SALES', 'ACCOUNTING', 'MECHANIC'])(
      'forbids %s from creating a site',
      async (role) => {
        harness.tenantContext.getAuthenticatedUser.mockReturnValue({
          ...adminUser,
          role,
        });
        await expect(
          service.createSite({
            legalEntityId: 'le-1',
            code: 'W',
            name: 'Wien',
          }),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(harness.prisma.site.create).not.toHaveBeenCalled();
      },
    );

    it('rejects a duplicate code with the SITE_CODE_TAKEN code', async () => {
      harness.prisma.legalEntity.findFirst.mockResolvedValue({
        id: 'le-1',
        is_active: true,
        country_iso: 'AT',
      });
      harness.prisma.site.findFirst.mockResolvedValue({ id: 'site-1' });
      await expect(
        service.createSite({
          legalEntityId: 'le-1',
          code: 'WIE',
          name: 'Wien',
        }),
      ).rejects.toMatchObject({ response: { code: 'SITE_CODE_TAKEN' } });
    });

    it('rejects an invalid opening window', async () => {
      harness.prisma.legalEntity.findFirst.mockResolvedValue({
        id: 'le-1',
        is_active: true,
        country_iso: 'AT',
      });
      const openingHours = validHours.map((hour, index) =>
        index === 0 ? { ...hour, openTime: '18:00' } : hour,
      );
      await expect(
        service.createSite({
          legalEntityId: 'le-1',
          code: 'W',
          name: 'Wien',
          openingHours,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects when the legal entity becomes inactive while creation waits for its lock', async () => {
      harness.prisma.legalEntity.findFirst.mockResolvedValue({
        id: 'le-1',
        is_active: true,
        country_iso: 'AT',
      });
      harness.prisma.legalEntity.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.createSite({ legalEntityId: 'le-1', code: 'W', name: 'Wien' }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(harness.prisma.site.create).not.toHaveBeenCalled();
    });

    it('creates a site with seven hours + TRANSIT atomically and derives AT defaults', async () => {
      harness.prisma.legalEntity.findFirst.mockResolvedValue({
        id: 'le-1',
        is_active: true,
        country_iso: 'AT',
      });
      harness.prisma.site.findFirst.mockResolvedValue(null);
      harness.prisma.site.create.mockResolvedValue({
        id: 'site-1',
        tenant_id: TENANT_ID,
        legal_entity_id: 'le-1',
        code: 'MAIN',
      });
      harness.prisma.workshopOpeningHour.createMany.mockResolvedValue({
        count: 7,
      });
      harness.prisma.storageLocation.create.mockResolvedValue({
        id: 'transit-1',
        is_system: true,
        type: 'in_transit',
      });

      const result = await service.createSite({
        legalEntityId: 'le-1',
        code: 'MAIN',
        name: 'Wien',
      });

      expect(result.id).toBe('site-1');
      expect(harness.prisma.site.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            timezone: 'Europe/Vienna',
            holiday_country_iso: 'AT',
            slot_minutes: 30,
          }),
        }),
      );
      expect(
        harness.prisma.workshopOpeningHour.createMany,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.arrayContaining([expect.any(Object)]),
        }),
      );
      expect(harness.prisma.storageLocation.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            code: 'TRANSIT',
            type: 'in_transit',
            is_system: true,
          }),
        }),
      );
      expect(harness.prisma.storageLocation.create).not.toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ type: 'vehicle_lot' }),
        }),
      );
    });

    it('derives DE defaults from the legal entity country', async () => {
      harness.prisma.legalEntity.findFirst.mockResolvedValue({
        id: 'le-1',
        is_active: true,
        country_iso: 'DE',
      });
      harness.prisma.site.findFirst.mockResolvedValue(null);
      harness.prisma.site.create.mockResolvedValue({ id: 'site-1' });
      harness.prisma.workshopOpeningHour.createMany.mockResolvedValue({
        count: 7,
      });
      harness.prisma.storageLocation.create.mockResolvedValue({
        id: 'transit-1',
      });

      await service.createSite({
        legalEntityId: 'le-1',
        code: 'MUC',
        name: 'München',
      });

      expect(harness.prisma.site.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            timezone: 'Europe/Berlin',
            holiday_country_iso: 'DE',
          }),
        }),
      );
    });

    it('rejects a site under an inactive legal entity with 422', async () => {
      harness.prisma.legalEntity.findFirst.mockResolvedValue({
        id: 'le-1',
        is_active: false,
      });

      await expect(
        service.createSite({ legalEntityId: 'le-1', code: 'W', name: 'Wien' }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(harness.prisma.site.create).not.toHaveBeenCalled();
    });

    it('runs site + hours + TRANSIT inside a single transaction (rollback safety)', async () => {
      harness.prisma.legalEntity.findFirst.mockResolvedValue({
        id: 'le-1',
        is_active: true,
        country_iso: 'AT',
      });
      harness.prisma.site.findFirst.mockResolvedValue(null);
      harness.prisma.site.create.mockResolvedValue({ id: 'site-1' });
      harness.prisma.workshopOpeningHour.createMany.mockResolvedValue({
        count: 7,
      });
      harness.prisma.storageLocation.create.mockRejectedValue(
        new Error('transit insert failed'),
      );
      harness.prisma.$transaction.mockImplementation(() => {
        throw new Error('transaction aborted');
      });

      await expect(
        service.createSite({
          legalEntityId: 'le-1',
          code: 'MAIN',
          name: 'Wien',
        }),
      ).rejects.toThrow('transaction aborted');

      expect(harness.prisma.$transaction).toHaveBeenCalled();
    });

    it('rejects a legal entity of another tenant (cross-tenant FK protection)', async () => {
      harness.prisma.legalEntity.findFirst.mockResolvedValue(null);
      await expect(
        service.createSite({
          legalEntityId: 'le-other-tenant',
          code: 'W',
          name: 'Wien',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('updateSite', () => {
    it('rejects any attempt to change legal_entity_id (immutable)', async () => {
      await expect(
        service.updateSite('site-1', {
          legalEntityId: 'le-2',
        } as never),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('blocks deactivation while the site holds stock, transfers or parked vehicles', async () => {
      harness.prisma.site.findFirst.mockResolvedValue({
        id: 'site-1',
        tenant_id: TENANT_ID,
        legal_entity_id: 'le-1',
        is_active: true,
      });
      harness.prisma.inventoryStock.count.mockResolvedValue(3);
      harness.prisma.vehicle.count.mockResolvedValue(0);
      harness.prisma.stockTransfer.count.mockResolvedValue(0);

      await expect(
        service.updateSite('site-1', { isActive: false }),
      ).rejects.toMatchObject({
        response: { code: 'SITE_DEACTIVATION_BLOCKED' },
        status: 422,
      });
      expect(harness.prisma.site.update).not.toHaveBeenCalled();
    });

    it.each([
      ['workshopOrder'],
      ['salesOrder'],
      ['purchaseOrder'],
      ['vehiclePurchase'],
      ['vehicleOrder'],
      ['vehicleSale'],
    ] as const)(
      'blocks deactivation while a %s is not in its terminal state',
      async (model) => {
        harness.prisma.site.findFirst.mockResolvedValue({
          id: 'site-1',
          tenant_id: TENANT_ID,
          legal_entity_id: 'le-1',
          is_active: true,
        });
        harness.prisma.inventoryStock.count.mockResolvedValue(0);
        harness.prisma.vehicle.count.mockResolvedValue(0);
        harness.prisma.stockTransfer.count.mockResolvedValue(0);
        harness.prisma[model].count.mockResolvedValue(1);

        await expect(
          service.updateSite('site-1', { isActive: false }),
        ).rejects.toMatchObject({
          response: { code: 'SITE_DEACTIVATION_BLOCKED' },
          status: 422,
        });
        expect(harness.prisma.site.update).not.toHaveBeenCalled();
      },
    );

    it('locks the site row before rechecking and toggling, inside the transaction', async () => {
      const order: string[] = [];
      harness.prisma.site.findFirst.mockResolvedValue({
        id: 'site-1',
        tenant_id: TENANT_ID,
        legal_entity_id: 'le-1',
        is_active: true,
        name: 'Graz',
      });
      harness.prisma.site.updateMany.mockImplementation(() => {
        order.push('lock');
        return Promise.resolve({ count: 1 });
      });
      harness.prisma.stockTransfer.count.mockImplementation(() => {
        order.push('recheck');
        return Promise.resolve(0);
      });
      harness.prisma.inventoryStock.count.mockResolvedValue(0);
      harness.prisma.vehicle.count.mockResolvedValue(0);
      harness.prisma.site.update.mockImplementation(() => {
        order.push('toggle');
        return Promise.resolve({ id: 'site-1', is_active: false });
      });

      await service.updateSite('site-1', { isActive: false });

      expect(order).toEqual(['lock', 'recheck', 'toggle']);
    });

    it('rejects when the site was deactivated concurrently (lock finds no active row)', async () => {
      harness.prisma.site.findFirst.mockResolvedValue({
        id: 'site-1',
        tenant_id: TENANT_ID,
        legal_entity_id: 'le-1',
        is_active: true,
      });
      harness.prisma.site.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.updateSite('site-1', { isActive: false }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(harness.prisma.site.update).not.toHaveBeenCalled();
    });

    it('clears the active site of users working on the deactivated site', async () => {
      harness.prisma.site.findFirst.mockResolvedValue({
        id: 'site-1',
        tenant_id: TENANT_ID,
        legal_entity_id: 'le-1',
        is_active: true,
      });
      harness.prisma.inventoryStock.count.mockResolvedValue(0);
      harness.prisma.vehicle.count.mockResolvedValue(0);
      harness.prisma.stockTransfer.count.mockResolvedValue(0);
      harness.prisma.user.findMany.mockResolvedValue([
        { firebaseUid: 'uid-1' },
      ]);
      harness.prisma.site.update.mockResolvedValue({ id: 'site-1' });

      await service.updateSite('site-1', { isActive: false });

      expect(harness.prisma.user.updateMany).toHaveBeenCalledWith({
        where: { active_site_id: 'site-1' },
        data: { active_site_id: null },
      });
      expect(
        harness.dashboardRealtime.emitSiteContextUpdated,
      ).toHaveBeenCalledWith('uid-1', null, TENANT_ID);
    });

    it('deactivates a site once the guard passes', async () => {
      harness.prisma.site.findFirst.mockResolvedValue({
        id: 'site-1',
        tenant_id: TENANT_ID,
        legal_entity_id: 'le-1',
        is_active: true,
        name: 'Graz',
      });
      harness.prisma.inventoryStock.count.mockResolvedValue(0);
      harness.prisma.vehicle.count.mockResolvedValue(0);
      harness.prisma.stockTransfer.count.mockResolvedValue(0);
      harness.prisma.site.update.mockResolvedValue({
        id: 'site-1',
        is_active: false,
      });

      await service.updateSite('site-1', { isActive: false });

      expect(harness.prisma.site.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ is_active: false }),
        }),
      );
    });

    it('notifies active site members and deduplicates users whose active site was cleared', async () => {
      harness.prisma.site.findFirst.mockResolvedValue({
        id: 'site-1',
        tenant_id: TENANT_ID,
        legal_entity_id: 'le-1',
        is_active: true,
        name: 'Graz',
      });
      harness.prisma.inventoryStock.count.mockResolvedValue(0);
      harness.prisma.vehicle.count.mockResolvedValue(0);
      harness.prisma.stockTransfer.count.mockResolvedValue(0);
      harness.prisma.user.findMany.mockResolvedValue([
        { firebaseUid: 'uid-1' },
      ]);
      harness.prisma.siteMembership.findMany.mockResolvedValue([
        { user: { firebaseUid: 'uid-1' } },
        { user: { firebaseUid: 'uid-2' } },
        { user: { firebaseUid: null } },
      ]);
      harness.prisma.site.update.mockResolvedValue({
        id: 'site-1',
        is_active: false,
      });

      await service.updateSite('site-1', { isActive: false });

      expect(
        harness.dashboardRealtime.emitSiteAccessScopeUpdated,
      ).toHaveBeenCalledTimes(2);
      expect(
        harness.dashboardRealtime.emitSiteAccessScopeUpdated,
      ).toHaveBeenNthCalledWith(1, 'uid-1');
      expect(
        harness.dashboardRealtime.emitSiteAccessScopeUpdated,
      ).toHaveBeenNthCalledWith(2, 'uid-2');
    });

    it.each(['SALES', 'ACCOUNTING', 'MECHANIC'])(
      'forbids %s from updating a site',
      async (role) => {
        harness.tenantContext.getAuthenticatedUser.mockReturnValue({
          ...adminUser,
          role,
        });
        await expect(
          service.updateSite('site-1', { name: 'X', isActive: false }),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(harness.prisma.site.update).not.toHaveBeenCalled();
      },
    );

    it('updates time zone and holiday region', async () => {
      harness.prisma.site.findFirst.mockResolvedValue({
        id: 'site-1',
        tenant_id: TENANT_ID,
        legal_entity_id: 'le-1',
        is_active: true,
        name: 'Graz',
        timezone: 'Europe/Vienna',
        holiday_country_iso: 'AT',
        holiday_subdivision_code: null,
      });
      harness.prisma.site.update.mockResolvedValue({ id: 'site-1' });

      await service.updateSite('site-1', {
        timezone: 'Europe/Berlin',
        holidayCountryIso: 'DE',
        holidaySubdivisionCode: 'DE-BY',
      });

      expect(harness.prisma.site.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            timezone: 'Europe/Berlin',
            holiday_country_iso: 'DE',
            holiday_subdivision_code: 'DE-BY',
          }),
        }),
      );
    });

    it('rejects a holiday region that does not belong to the holiday country', async () => {
      harness.prisma.site.findFirst.mockResolvedValue({
        id: 'site-1',
        tenant_id: TENANT_ID,
        legal_entity_id: 'le-1',
        is_active: true,
        holiday_country_iso: 'AT',
      });
      await expect(
        service.updateSite('site-1', { holidaySubdivisionCode: 'DE-BY' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(harness.prisma.site.update).not.toHaveBeenCalled();
    });

    it('rejects an unknown time zone', async () => {
      await expect(
        service.updateSite('site-1', { timezone: 'Mars/Base' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('blocks reactivation when the parent legal entity is inactive', async () => {
      harness.prisma.site.findFirst.mockResolvedValue({
        id: 'site-1',
        tenant_id: TENANT_ID,
        legal_entity_id: 'le-1',
        is_active: false,
      });
      harness.prisma.legalEntity.findFirst.mockResolvedValue({
        is_active: false,
      });

      await expect(
        service.updateSite('site-1', { isActive: true }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('allows name/address updates', async () => {
      harness.prisma.site.findFirst.mockResolvedValue({
        id: 'site-1',
        tenant_id: TENANT_ID,
        legal_entity_id: 'le-1',
        is_active: true,
      });
      harness.prisma.site.update.mockResolvedValue({
        id: 'site-1',
        name: 'Wien Süd',
      });

      const result = await service.updateSite('site-1', { name: 'Wien Süd' });
      expect(result.name).toBe('Wien Süd');
    });
  });

  describe('deleteSite', () => {
    it('blocks hard delete when the site has memberships', async () => {
      harness.prisma.site.findFirst.mockResolvedValue({
        id: 'site-1',
        tenant_id: TENANT_ID,
        storageLocations: [],
        _count: {
          memberships: 1,
          bays: 0,
          storageLocations: 0,
          openingHours: 0,
          holidays: 0,
        },
      });

      await expect(service.deleteSite('site-1')).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('deletes a pristine site together with its empty system transit location', async () => {
      harness.prisma.site.findFirst.mockResolvedValue({
        id: 'site-1',
        tenant_id: TENANT_ID,
        storageLocations: [
          { id: 'transit-1', is_system: true, type: 'in_transit' },
        ],
        _count: {
          memberships: 0,
          bays: 0,
          storageLocations: 1,
          openingHours: 0,
          holidays: 0,
        },
      });
      harness.prisma.vehicle.count.mockResolvedValue(0);
      harness.prisma.storageLocation.deleteMany.mockResolvedValue({ count: 1 });
      harness.prisma.workshopOpeningHour.deleteMany.mockResolvedValue({
        count: 0,
      });
      harness.prisma.workshopHoliday.deleteMany.mockResolvedValue({ count: 0 });
      harness.prisma.site.delete.mockResolvedValue({ id: 'site-1' });

      const result = await service.deleteSite('site-1');
      expect(result).toEqual({ deleted: true });
      expect(harness.prisma.storageLocation.deleteMany).toHaveBeenCalled();
      expect(harness.prisma.site.delete).toHaveBeenCalled();
    });

    it('blocks hard delete when a non-system storage location exists', async () => {
      harness.prisma.site.findFirst.mockResolvedValue({
        id: 'site-1',
        tenant_id: TENANT_ID,
        storageLocations: [{ id: 'warehouse-1', is_system: false }],
        _count: {
          memberships: 0,
          bays: 0,
          storageLocations: 1,
          openingHours: 0,
          holidays: 0,
        },
      });

      await expect(service.deleteSite('site-1')).rejects.toBeInstanceOf(
        ConflictException,
      );
    });
  });

  describe('resolveDefaultSiteId (ruling 11/53)', () => {
    it('returns the first active site', async () => {
      harness.prisma.site.findFirst.mockResolvedValue({ id: 'site-active' });

      const id = await service.resolveDefaultSiteId(TENANT_ID);
      expect(id).toBe('site-active');
      expect(harness.prisma.site.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: TENANT_ID, is_active: true },
        }),
      );
    });

    it('fails when the tenant has no active site (all-inactive regression)', async () => {
      harness.prisma.site.findFirst.mockResolvedValue(null);

      await expect(
        service.resolveDefaultSiteId(TENANT_ID),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('addSiteMembership', () => {
    it('adds a membership for an active TenantMember', async () => {
      harness.prisma.site.findFirst.mockResolvedValue({ id: 'site-1' });
      harness.prisma.tenantMember.findFirst.mockResolvedValue({
        id: 'tm-1',
        is_active: true,
      });
      harness.prisma.siteMembership.findFirst.mockResolvedValue(null);
      harness.prisma.siteMembership.create.mockResolvedValue({
        id: 'sm-1',
        site_id: 'site-1',
      });

      const result = await service.addSiteMembership('site-1', {
        userId: 'u-2',
      });
      expect(result.id).toBe('sm-1');
    });

    it('rejects a user with no TenantMember in the tenant', async () => {
      harness.prisma.site.findFirst.mockResolvedValue({ id: 'site-1' });
      harness.prisma.tenantMember.findFirst.mockResolvedValue(null);

      await expect(
        service.addSiteMembership('site-1', { userId: 'u-2' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects an inactive TenantMember with 422', async () => {
      harness.prisma.site.findFirst.mockResolvedValue({ id: 'site-1' });
      harness.prisma.tenantMember.findFirst.mockResolvedValue({
        id: 'tm-1',
        is_active: false,
      });

      await expect(
        service.addSiteMembership('site-1', { userId: 'u-2' }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
    });
  });

  describe('removeSiteMembership', () => {
    it('clears active_site_id when the removed membership matches', async () => {
      harness.prisma.site.findFirst.mockResolvedValue({ id: 'site-1' });
      harness.prisma.siteMembership.findFirst.mockResolvedValue({
        id: 'sm-1',
        site_id: 'site-1',
        user_id: 'u-1',
      });

      await service.removeSiteMembership('site-1', 'u-1');

      expect(harness.prisma.siteMembership.delete).toHaveBeenCalledWith({
        where: { id: 'sm-1' },
      });
      expect(harness.prisma.user.updateMany).toHaveBeenCalledWith({
        where: { active_site_id: 'site-1', id: 'u-1' },
        data: { active_site_id: null },
      });
    });
  });
});
