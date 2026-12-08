import { ValidationPipe } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';
import {
  CreatePlatformTenantDto,
  InvitePlatformTenantAdminDto,
  UpdatePlatformTenantDto,
} from './dto/platform-tenant.dto.js';
import { TENANT_READ_CONCURRENCY } from './platform-tenant-onboarding.js';
import { PlatformAdminService } from './platform-admin.service.js';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import type { TenantMemberService } from '../tenant-member/tenant-member.service.js';

const mockSystemPrisma = {
  tenant: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    count: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  tenantMember: { findMany: jest.fn().mockResolvedValue([]) },
  site: { findMany: jest.fn().mockResolvedValue([]) },
  financeSettings: { findMany: jest.fn().mockResolvedValue([]) },
  $transaction: jest.fn(),
};

const EMPTY_ONBOARDING = {
  steps: {
    adminInvited: false,
    legalEntity: false,
    site: false,
    financeSettings: false,
    firstData: false,
  },
  doneCount: 0,
  totalCount: 5,
  nextStep: 'adminInvited',
};

const mockPrisma = {
  legalEntity: { findFirst: jest.fn().mockResolvedValue(null) },
  customer: { findFirst: jest.fn().mockResolvedValue(null) },
};

const mockTenantMembers = {
  inviteIntoTenantAsPlatformAdmin: jest.fn(),
};

describe('Platform tenant DTO validation', () => {
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });

  it('rejects plan on CreatePlatformTenantDto', async () => {
    await expect(
      pipe.transform(
        { name: 'North Branch', slug: 'north-branch', plan: 'STANDARD' },
        { type: 'body', metatype: CreatePlatformTenantDto },
      ),
    ).rejects.toThrow();
  });

  it('rejects plan on UpdatePlatformTenantDto', async () => {
    await expect(
      pipe.transform(
        { name: 'North Branch', plan: 'PREMIUM' },
        { type: 'body', metatype: UpdatePlatformTenantDto },
      ),
    ).rejects.toThrow();
  });
});

describe('PlatformAdminService', () => {
  let service: PlatformAdminService;

  beforeEach(() => {
    jest.clearAllMocks();
    mockSystemPrisma.$transaction.mockImplementation(
      async (fn: (tx: typeof mockSystemPrisma) => Promise<unknown>) =>
        fn(mockSystemPrisma),
    );
    service = new PlatformAdminService(
      mockSystemPrisma as unknown as SystemPrismaService,
      mockPrisma as unknown as PrismaService,
      mockTenantMembers as unknown as TenantMemberService,
    );
  });

  describe('inviteAdmin', () => {
    const dto = { email: 'chef@example.com', role: 'ADMIN' as const };
    const caller = { userId: 'root' } as AuthenticatedUser;

    it('invites into the explicit target tenant', async () => {
      mockSystemPrisma.tenant.findFirst.mockResolvedValue({
        id: 'tenant-2',
        is_active: true,
      });
      mockTenantMembers.inviteIntoTenantAsPlatformAdmin.mockResolvedValue({
        id: 'member-1',
      });

      await expect(
        service.inviteAdmin('tenant-2', dto, caller),
      ).resolves.toEqual({
        id: 'member-1',
      });
      expect(
        mockTenantMembers.inviteIntoTenantAsPlatformAdmin,
      ).toHaveBeenCalledWith('tenant-2', dto, caller);
    });

    it('rejects an unknown tenant with PLATFORM_TENANT_NOT_FOUND', async () => {
      mockSystemPrisma.tenant.findFirst.mockResolvedValue(null);

      await expect(
        service.inviteAdmin('missing', dto, caller),
      ).rejects.toMatchObject({
        response: { code: 'PLATFORM_TENANT_NOT_FOUND' },
      });
      expect(
        mockTenantMembers.inviteIntoTenantAsPlatformAdmin,
      ).not.toHaveBeenCalled();
    });

    it('rejects an inactive tenant with PLATFORM_TENANT_INACTIVE', async () => {
      mockSystemPrisma.tenant.findFirst.mockResolvedValue({
        id: 'tenant-2',
        is_active: false,
      });

      await expect(
        service.inviteAdmin('tenant-2', dto, caller),
      ).rejects.toMatchObject({
        response: { code: 'PLATFORM_TENANT_INACTIVE' },
      });
    });

    it('rejects roles other than OWNER and ADMIN in the DTO', async () => {
      const pipe = new ValidationPipe({ whitelist: true, transform: true });
      await expect(
        pipe.transform(
          { email: 'chef@example.com', role: 'TECH' },
          { type: 'body', metatype: InvitePlatformTenantAdminDto },
        ),
      ).rejects.toThrow();
    });
  });

  it('lists tenants with membership counts in a paginated response', async () => {
    mockSystemPrisma.tenant.findMany.mockResolvedValue([
      {
        id: 'tenant-1',
        name: 'Default Workshop',
        slug: 'default-workshop',
        is_active: true,
        created_at: new Date('2026-04-23T10:00:00.000Z'),
        updated_at: new Date('2026-04-23T11:00:00.000Z'),
        _count: {
          memberships: 3,
        },
      },
    ]);
    mockSystemPrisma.tenant.count.mockResolvedValue(1);

    const result = await service.findAll({ page: 1, limit: 25 });

    expect(mockSystemPrisma.tenant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: {
          _count: {
            select: { memberships: true },
          },
        },
      }),
    );
    expect(result).toEqual({
      data: [
        {
          id: 'tenant-1',
          name: 'Default Workshop',
          slug: 'default-workshop',
          isActive: true,
          memberCount: 3,
          onboarding: EMPTY_ONBOARDING,
          createdAt: new Date('2026-04-23T10:00:00.000Z'),
          updatedAt: new Date('2026-04-23T11:00:00.000Z'),
        },
      ],
      meta: {
        total: 1,
        page: 1,
        limit: 25,
        totalPages: 1,
      },
    });
    expect(result.data[0]).not.toHaveProperty('plan');
  });

  describe('onboarding progress', () => {
    const row = (id: string) => ({
      id,
      name: id,
      slug: id,
      is_active: true,
      created_at: new Date('2026-04-23T10:00:00.000Z'),
      updated_at: new Date('2026-04-23T10:00:00.000Z'),
      _count: { memberships: 0 },
    });

    it('reports 0/5 for a fresh tenant and 5/5 for a fully set up one, scoped by tenant_id', async () => {
      mockSystemPrisma.tenant.findMany.mockResolvedValue([
        row('fresh'),
        row('full'),
      ]);
      mockSystemPrisma.tenant.count.mockResolvedValue(2);
      const scoped = [{ tenant_id: 'full' }];
      mockSystemPrisma.tenantMember.findMany.mockResolvedValueOnce(scoped);
      mockPrisma.legalEntity.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'le-1' });
      mockSystemPrisma.site.findMany.mockResolvedValueOnce(scoped);
      mockSystemPrisma.financeSettings.findMany.mockResolvedValueOnce([
        {
          tenant_id: 'full',
          lock_date: new Date('2026-01-01T00:00:00.000Z'),
          next_invoice_number: 1,
          next_sales_order_number: 1001,
          next_workshop_order_number: 1,
        },
      ]);
      mockPrisma.customer.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'c-1' });

      const result = await service.findAll({ page: 1, limit: 25 });

      expect(result.data[0].onboarding).toEqual(EMPTY_ONBOARDING);
      expect(result.data[1].onboarding).toMatchObject({
        doneCount: 5,
        totalCount: 5,
        nextStep: null,
      });
      expect(mockSystemPrisma.site.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: { in: ['fresh', 'full'] } },
        }),
      );
    });

    it('lists the open step in order when only some steps are done', async () => {
      mockSystemPrisma.tenant.findMany.mockResolvedValue([row('partial')]);
      mockSystemPrisma.tenant.count.mockResolvedValue(1);
      mockSystemPrisma.tenantMember.findMany.mockResolvedValueOnce([
        { tenant_id: 'partial' },
      ]);
      mockSystemPrisma.financeSettings.findMany.mockResolvedValueOnce([
        {
          tenant_id: 'partial',
          lock_date: null,
          next_invoice_number: 4,
          next_sales_order_number: 1001,
          next_workshop_order_number: 1,
        },
      ]);

      const result = await service.findAll({ page: 1, limit: 25 });

      expect(result.data[0].onboarding).toMatchObject({
        steps: {
          adminInvited: true,
          legalEntity: false,
          site: false,
          financeSettings: true,
          firstData: false,
        },
        doneCount: 2,
        nextStep: 'legalEntity',
      });
    });

    it('reads tenant-scoped rows with bounded concurrency', async () => {
      const ids = Array.from({ length: 10 }, (_, i) => `t-${i}`);
      mockSystemPrisma.tenant.findMany.mockResolvedValue(ids.map(row));
      mockSystemPrisma.tenant.count.mockResolvedValue(ids.length);
      let inFlight = 0;
      let maxInFlight = 0;
      mockPrisma.legalEntity.findFirst.mockImplementation(async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight -= 1;
        return null;
      });

      await service.findAll({ page: 1, limit: 25 });

      expect(mockPrisma.legalEntity.findFirst).toHaveBeenCalledTimes(10);
      expect(maxInFlight).toBeLessThanOrEqual(TENANT_READ_CONCURRENCY);
      mockPrisma.legalEntity.findFirst.mockReset().mockResolvedValue(null);
    });

    it('does not query onboarding data for an empty page', async () => {
      mockSystemPrisma.tenant.findMany.mockResolvedValue([]);
      mockSystemPrisma.tenant.count.mockResolvedValue(0);
      await service.findAll({ page: 1, limit: 25 });
      expect(mockPrisma.legalEntity.findFirst).not.toHaveBeenCalled();
    });
  });

  it('creates a tenant and its default finance settings in one transaction', async () => {
    const tenantCreate = jest.fn().mockResolvedValue({
      id: 'tenant-2',
      name: 'North Branch',
      slug: 'north-branch',
      is_active: true,
      created_at: new Date('2026-04-23T12:00:00.000Z'),
      updated_at: new Date('2026-04-23T12:00:00.000Z'),
      _count: { memberships: 0 },
    });
    const financeSettingsCreate = jest.fn().mockResolvedValue(undefined);
    const tenantRoleFindMany = jest.fn().mockResolvedValue([]);
    const tenantRoleCreate = jest.fn().mockResolvedValue({ id: 'role-1' });
    const inspectionTemplateUpsert = jest.fn().mockResolvedValue({
      id: 'template-2',
    });
    const inspectionTemplateItemUpsert = jest.fn().mockResolvedValue(undefined);
    const vehicleEquipmentOptionUpsert = jest.fn().mockResolvedValue(undefined);

    mockSystemPrisma.$transaction.mockImplementation(async (callback) =>
      callback({
        $executeRaw: jest.fn(),
        tenantRole: { findMany: tenantRoleFindMany, create: tenantRoleCreate },
        tenant: { create: tenantCreate },
        financeSettings: { create: financeSettingsCreate },
        inspectionTemplate: { upsert: inspectionTemplateUpsert },
        inspectionTemplateItem: { upsert: inspectionTemplateItemUpsert },
        vehicleEquipmentOption: { upsert: vehicleEquipmentOptionUpsert },
      }),
    );

    const result = await service.create({
      name: 'North Branch',
      slug: 'north-branch',
    });

    expect(tenantCreate).toHaveBeenCalledWith({
      data: {
        name: 'North Branch',
        slug: 'north-branch',
      },
      include: {
        _count: {
          select: { memberships: true },
        },
      },
    });
    expect(tenantRoleCreate.mock.calls.map(([arg]) => arg.data)).toEqual([
      expect.objectContaining({ tenant_id: 'tenant-2', system_key: 'ADMIN' }),
      expect.objectContaining({ tenant_id: 'tenant-2', system_key: 'TECH' }),
      expect.objectContaining({ tenant_id: 'tenant-2', system_key: 'SALES' }),
    ]);
    expect(financeSettingsCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenant_id: 'tenant-2',
        fiscal_year_start_month: 1,
        next_invoice_number: 1,
        next_sales_order_number: 1001,
        next_workshop_order_number: 1,
      }),
    });
    expect(inspectionTemplateUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id_code_version: {
            tenant_id: 'tenant-2',
            code: 'PICKERL_57A_PREP',
            version: 1,
          },
        },
      }),
    );
    expect(result).toMatchObject({
      id: 'tenant-2',
      slug: 'north-branch',
      memberCount: 0,
      onboarding: EMPTY_ONBOARDING,
    });
    expect(result).not.toHaveProperty('plan');
  });

  it('updates a tenant without persisting plan metadata', async () => {
    mockSystemPrisma.tenant.update.mockResolvedValue({
      id: 'tenant-2',
      name: 'North Branch Updated',
      slug: 'north-branch',
      is_active: false,
      created_at: new Date('2026-04-23T12:00:00.000Z'),
      updated_at: new Date('2026-04-23T13:00:00.000Z'),
      _count: { memberships: 2 },
    });

    const result = await service.update('tenant-2', {
      name: 'North Branch Updated',
      isActive: false,
    });

    expect(mockSystemPrisma.tenant.update).toHaveBeenCalledWith({
      where: { id: 'tenant-2' },
      data: {
        name: 'North Branch Updated',
        is_active: false,
      },
      include: {
        _count: {
          select: { memberships: true },
        },
      },
    });
    expect(result).toMatchObject({
      name: 'North Branch Updated',
      isActive: false,
      memberCount: 2,
    });
    expect(result).not.toHaveProperty('plan');
  });

  it('rejects deactivating the tenant the caller is signed in to', async () => {
    await expect(
      service.update('tenant-1', { isActive: false }, 'tenant-1'),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'PLATFORM_TENANT_SELF_DEACTIVATION_FORBIDDEN' },
    });
    expect(mockSystemPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('allows deactivating another tenant and reactivating the own tenant', async () => {
    mockSystemPrisma.tenant.update.mockResolvedValue({
      id: 'tenant-1',
      name: 'Default Workshop',
      slug: 'default-workshop',
      is_active: true,
      custom_fields_enabled: false,
      public_api_write_enabled: false,
      created_at: new Date('2026-04-23T10:00:00.000Z'),
      updated_at: new Date('2026-04-23T11:00:00.000Z'),
      _count: { memberships: 3 },
    });
    const other = await service.update(
      'tenant-1',
      { isActive: false },
      'tenant-2',
    );
    const own = await service.update(
      'tenant-1',
      { isActive: true },
      'tenant-1',
    );
    expect(other.id).toBe('tenant-1');
    expect(own.id).toBe('tenant-1');
    expect(mockSystemPrisma.tenant.update).toHaveBeenCalledTimes(2);
  });
});
