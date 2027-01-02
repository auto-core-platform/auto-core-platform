import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { Prisma } from '@prisma/client';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';
import {
  CreatePlatformTenantDto,
  InvitePlatformTenantAdminDto,
  UpdatePlatformTenantDto,
} from './dto/platform-tenant.dto.js';
import { TENANT_READ_CONCURRENCY } from './platform-tenant-onboarding.js';
import {
  COMPLETE_ROWS,
  fakeSetupPrisma,
  type SetupRows,
} from '../tenant-setup/tenant-setup-status.spec.support.js';
import { PlatformAdminService } from './platform-admin.service.js';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import type { EventEmitter2 } from '@nestjs/event-emitter';
import { TENANT_ACCESS_REVOKED_EVENT } from '../auth/scope-context/session-ended.event.js';
import type { TenantMemberService } from '../tenant-member/tenant-member.service.js';

const mockEvents = {
  emitAsync: jest.fn().mockResolvedValue([]),
};

const mockSystemPrisma = {
  tenant: {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    findMany: jest.fn(),
    count: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  auditLog: { create: jest.fn(), findMany: jest.fn() },
  tenantMember: { findMany: jest.fn() },
  user: { findMany: jest.fn().mockResolvedValue([]) },
  $transaction: jest.fn(),
};

const EMPTY_ONBOARDING = {
  steps: {
    company: false,
    site: false,
    team: false,
    workstations: false,
    accounting: false,
    firstOrder: false,
    firstInvoice: false,
  },
  doneCount: 0,
  totalCount: 7,
  nextStep: 'company',
};

const setupRows: Record<string, SetupRows> = {};
const mockPrisma = fakeSetupPrisma(setupRows);

const superAdmin = {
  userId: 'root-user',
  email: 'root@example.com',
  platformRole: 'SUPER_ADMIN',
  tenantId: 'tenant-root',
  role: 'ADMIN',
} as AuthenticatedUser;

const tenantRow = {
  id: 'tenant-2',
  name: 'North Branch',
  slug: 'north-branch',
  is_active: true,
  custom_fields_enabled: false,
  public_api_write_enabled: false,
  counter_collective_billing_enabled: false,
  created_at: new Date('2026-04-23T12:00:00.000Z'),
  updated_at: new Date('2026-04-23T13:00:00.000Z'),
  _count: { memberships: 2 },
};

const mockTenantMembers = {
  inviteIntoTenantAsPlatformAdmin: jest.fn(),
  resendInviteAsPlatformAdmin: jest.fn(),
  resolveMemberInvitationStatuses: jest.fn(),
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
      mockEvents as unknown as EventEmitter2,
    );
  });

  describe('length limits (AUT-1510)', () => {
    const longName = 'A'.repeat(121);
    const longSlug = 'a'.repeat(64);

    it.each([
      [
        'create',
        { name: longName, slug: 'ok' },
        'PLATFORM_TENANT_NAME_TOO_LONG',
      ],
      [
        'create',
        { name: 'X', slug: longSlug },
        'PLATFORM_TENANT_SLUG_TOO_LONG',
      ],
      ['update', { name: longName }, 'PLATFORM_TENANT_NAME_TOO_LONG'],
      ['update', { slug: longSlug }, 'PLATFORM_TENANT_SLUG_TOO_LONG'],
    ] as const)(
      '%s rejects %j with 400 %s',
      async (method, payload, expectedCode) => {
        const call =
          method === 'create'
            ? service.create(
                payload as { name: string; slug: string },
                superAdmin,
              )
            : service.update('tenant-1', payload, superAdmin);
        const error: unknown = await call.catch((e: unknown) => e);
        expect(error).toBeInstanceOf(BadRequestException);
        expect(error).toMatchObject({ response: { code: expectedCode } });
        expect(mockSystemPrisma.$transaction).not.toHaveBeenCalled();
      },
    );
  });

  describe('slug validation (AUT-1507)', () => {
    it.each(['Autohaus Gruber', 'Default Workshop', 'a--b', '-a', ''])(
      'create rejects %p with PLATFORM_TENANT_SLUG_INVALID',
      async (slug) => {
        await expect(
          service.create({ name: 'X', slug }, superAdmin),
        ).rejects.toMatchObject({
          response: { code: 'PLATFORM_TENANT_SLUG_INVALID' },
        });
        expect(mockSystemPrisma.$transaction).not.toHaveBeenCalled();
      },
    );

    it('update rejects an invalid slug with PLATFORM_TENANT_SLUG_INVALID', async () => {
      await expect(
        service.update('tenant-1', { slug: 'Default Workshop' }, superAdmin),
      ).rejects.toMatchObject({
        response: { code: 'PLATFORM_TENANT_SLUG_INVALID' },
      });
      expect(mockSystemPrisma.$transaction).not.toHaveBeenCalled();
    });

    it('DTO no longer answers with a generic regex message', async () => {
      const pipe = new ValidationPipe({ whitelist: true, transform: true });
      await expect(
        pipe.transform(
          { name: 'X', slug: 'Autohaus Gruber' },
          { type: 'body', metatype: CreatePlatformTenantDto },
        ),
      ).resolves.toMatchObject({ slug: 'Autohaus Gruber' });
    });
  });

  describe('listMembers', () => {
    it('lists only the target tenant members, owners and admins first', async () => {
      mockSystemPrisma.tenant.findFirst.mockResolvedValue({ id: 'tenant-2' });
      const createdAt = new Date('2026-01-01T00:00:00Z');
      mockTenantMembers.resolveMemberInvitationStatuses.mockResolvedValue(
        new Map([['fb-u1', 'INVITED']]),
      );
      mockSystemPrisma.tenantMember.findMany.mockResolvedValue([
        {
          id: 'm1',
          role: 'TECH',
          is_active: true,
          createdAt,
          user: {
            id: 'u1',
            email: 'tech@x.at',
            firstName: null,
            lastName: null,
            firebaseUid: 'fb-u1',
          },
        },
        {
          id: 'm2',
          role: 'ADMIN',
          is_active: false,
          createdAt,
          user: {
            id: 'u2',
            email: 'admin@x.at',
            firstName: 'Ada',
            lastName: 'Min',
          },
        },
      ]);

      const result = await service.listMembers('tenant-2');

      expect(mockSystemPrisma.tenantMember.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { tenant_id: 'tenant-2' } }),
      );
      expect(result.map((m) => m.email)).toEqual(['admin@x.at', 'tech@x.at']);
      expect(result[0]).toMatchObject({
        displayName: 'Ada Min',
        isActive: false,
      });
      expect(result[1].displayName).toBeNull();
      expect(result.map((m) => m.invitationStatus)).toEqual([null, 'INVITED']);
    });

    it('answers PLATFORM_TENANT_NOT_FOUND for an unknown tenant', async () => {
      mockSystemPrisma.tenant.findFirst.mockResolvedValue(null);
      await expect(service.listMembers('missing')).rejects.toMatchObject({
        response: { code: 'PLATFORM_TENANT_NOT_FOUND' },
      });
      expect(mockSystemPrisma.tenantMember.findMany).not.toHaveBeenCalled();
    });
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

    it.each([
      ['an unknown', null, 'PLATFORM_TENANT_NOT_FOUND'],
      [
        'an inactive',
        { id: 'tenant-2', is_active: false },
        'PLATFORM_TENANT_INACTIVE',
      ],
    ])('rejects a resend into %s tenant', async (_name, tenant, code) => {
      mockSystemPrisma.tenant.findFirst.mockResolvedValue(tenant);

      await expect(
        service.resendInvite('tenant-2', 'member-1', caller),
      ).rejects.toMatchObject({ response: { code } });
      expect(
        mockTenantMembers.resendInviteAsPlatformAdmin,
      ).not.toHaveBeenCalled();
    });

    it('resends within the explicit target tenant', async () => {
      mockSystemPrisma.tenant.findFirst.mockResolvedValue({
        id: 'tenant-2',
        is_active: true,
      });

      await service.resendInvite('tenant-2', 'member-1', caller);

      expect(
        mockTenantMembers.resendInviteAsPlatformAdmin,
      ).toHaveBeenCalledWith('tenant-2', 'member-1', caller);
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
          hasOwner: false,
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

  it.each([
    [{}, { is_active: true }],
    [{ includeInactive: true }, {}],
    [{ onlyInactive: true }, { is_active: false }],
    [{ includeInactive: true, onlyInactive: true }, { is_active: false }],
  ])('filters the tenant status for %j', async (query, where) => {
    mockSystemPrisma.tenant.findMany.mockResolvedValue([]);
    mockSystemPrisma.tenant.count.mockResolvedValue(0);

    await service.findAll({ page: 1, limit: 10, ...query });

    expect(mockSystemPrisma.tenant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where }),
    );
  });

  it('passes search, paging and sort to the database query', async () => {
    mockSystemPrisma.tenant.findMany.mockResolvedValue([]);
    mockSystemPrisma.tenant.count.mockResolvedValue(150);

    const result = await service.findAll({
      search: 'tenant-150',
      includeInactive: true,
      page: 2,
      limit: 10,
      sortField: 'memberCount',
      sortDirection: 'desc',
    });

    expect(mockSystemPrisma.tenant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 10,
        take: 10,
        where: {
          OR: [
            { name: { contains: 'tenant-150', mode: 'insensitive' } },
            { slug: { contains: 'tenant-150', mode: 'insensitive' } },
          ],
        },
        orderBy: [
          { memberships: { _count: 'desc' } },
          { created_at: 'asc' },
          { id: 'asc' },
        ],
      }),
    );
    expect(result.meta).toEqual({
      total: 150,
      page: 2,
      limit: 10,
      totalPages: 15,
    });
  });

  it('sorts by creation date, newest first, when asked', async () => {
    mockSystemPrisma.tenant.findMany.mockResolvedValue([]);
    mockSystemPrisma.tenant.count.mockResolvedValue(0);

    await service.findAll({ sortField: 'createdAt', sortDirection: 'desc' });

    expect(mockSystemPrisma.tenant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ created_at: 'desc' }, { id: 'asc' }],
      }),
    );
  });

  it('keeps creation order when no sort is requested', async () => {
    mockSystemPrisma.tenant.findMany.mockResolvedValue([]);
    mockSystemPrisma.tenant.count.mockResolvedValue(0);

    await service.findAll({});

    expect(mockSystemPrisma.tenant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
      }),
    );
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

    afterEach(() => {
      for (const id of Object.keys(setupRows)) delete setupRows[id];
    });

    it('reports the shared setup list per tenant, as status only', async () => {
      mockSystemPrisma.tenant.findMany.mockResolvedValue([
        row('fresh'),
        row('full'),
      ]);
      mockSystemPrisma.tenant.count.mockResolvedValue(2);
      setupRows.full = COMPLETE_ROWS;

      const result = await service.findAll({ page: 1, limit: 25 });

      expect(result.data[0].onboarding).toEqual(EMPTY_ONBOARDING);
      // No ids or other tenant content reach the platform.
      expect(result.data[1].onboarding).toEqual({
        steps: Object.fromEntries(
          Object.keys(EMPTY_ONBOARDING.steps).map((id) => [id, true]),
        ),
        doneCount: 7,
        totalCount: 7,
        nextStep: null,
      });
    });

    it('reports an owner only for the tenant with an active OWNER membership', async () => {
      mockSystemPrisma.tenant.findMany.mockResolvedValue([
        row('admin-only'),
        row('owned'),
      ]);
      mockSystemPrisma.tenant.count.mockResolvedValue(2);
      mockSystemPrisma.tenantMember.findMany.mockResolvedValueOnce([
        { tenant_id: 'owned' },
      ]);

      const result = await service.findAll({ page: 1, limit: 25 });

      expect(result.data.map((tenant) => tenant.hasOwner)).toEqual([
        false,
        true,
      ]);
      expect(mockSystemPrisma.tenantMember.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: { in: ['admin-only', 'owned'] },
            is_active: true,
            is_owner: true,
          },
        }),
      );
    });

    it('reads tenants with bounded concurrency', async () => {
      const ids = Array.from({ length: 10 }, (_, i) => `t-${i}`);
      mockSystemPrisma.tenant.findMany.mockResolvedValue(ids.map(row));
      mockSystemPrisma.tenant.count.mockResolvedValue(ids.length);
      const original = mockPrisma.legalEntity.findMany.getMockImplementation();
      let inFlight = 0;
      let maxInFlight = 0;
      mockPrisma.legalEntity.findMany.mockImplementation(async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight -= 1;
        return [];
      });

      await service.findAll({ page: 1, limit: 25 });

      expect(mockPrisma.legalEntity.findMany).toHaveBeenCalledTimes(10);
      expect(maxInFlight).toBeLessThanOrEqual(TENANT_READ_CONCURRENCY);
      mockPrisma.legalEntity.findMany.mockImplementation(original!);
    });

    it('does not query onboarding data for an empty page', async () => {
      mockSystemPrisma.tenant.findMany.mockResolvedValue([]);
      mockSystemPrisma.tenant.count.mockResolvedValue(0);
      await service.findAll({ page: 1, limit: 25 });
      expect(mockPrisma.legalEntity.findMany).not.toHaveBeenCalled();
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
    const auditCreate = jest.fn().mockResolvedValue(undefined);
    const inspectionTemplateItemUpsert = jest.fn().mockResolvedValue(undefined);
    const vehicleEquipmentOptionUpsert = jest.fn().mockResolvedValue(undefined);

    mockSystemPrisma.$transaction.mockImplementation(async (callback) =>
      callback({
        $executeRaw: jest.fn(),
        tenantRole: { findMany: tenantRoleFindMany, create: tenantRoleCreate },
        tenant: { create: tenantCreate },
        auditLog: { create: auditCreate },
        financeSettings: { create: financeSettingsCreate },
        inspectionTemplate: { upsert: inspectionTemplateUpsert },
        inspectionTemplateItem: { upsert: inspectionTemplateItemUpsert },
        vehicleEquipmentOption: { upsert: vehicleEquipmentOptionUpsert },
      }),
    );

    const result = await service.create(
      { name: 'North Branch', slug: 'north-branch' },
      superAdmin,
    );

    expect(auditCreate).toHaveBeenCalledTimes(1);
    expect(auditCreate.mock.calls[0][0].data).toMatchObject({
      tenant_id: 'tenant-2',
      entity_type: 'Tenant',
      entity_id: 'tenant-2',
      action: 'CREATE',
      actor_user_id: 'root-user',
      after: expect.objectContaining({
        name: 'North Branch',
        slug: 'north-branch',
        isActive: true,
      }),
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
      expect.objectContaining({
        tenant_id: 'tenant-2',
        system_key: 'ACCOUNTING',
      }),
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

    mockSystemPrisma.tenant.findUnique.mockResolvedValue(tenantRow);
    const result = await service.update(
      'tenant-2',
      { name: 'North Branch Updated', isActive: false },
      superAdmin,
    );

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

  it('maps an unknown tenant id (P2025) to PLATFORM_TENANT_NOT_FOUND', async () => {
    mockSystemPrisma.tenant.findUnique.mockResolvedValue(null);
    mockSystemPrisma.tenant.update.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('not found', {
        code: 'P2025',
        clientVersion: 'test',
      }),
    );

    await expect(
      service.update('tenant-x', { name: 'X' }, superAdmin),
    ).rejects.toMatchObject({
      status: 404,
      response: { code: 'PLATFORM_TENANT_NOT_FOUND' },
    });
  });

  it('rejects deactivating the tenant the caller is signed in to', async () => {
    await expect(
      service.update(
        'tenant-1',
        { isActive: false },
        {
          ...superAdmin,
          tenantId: 'tenant-1',
        },
      ),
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
      counter_collective_billing_enabled: false,
      created_at: new Date('2026-04-23T10:00:00.000Z'),
      updated_at: new Date('2026-04-23T11:00:00.000Z'),
      _count: { memberships: 3 },
    });
    mockSystemPrisma.tenant.findUnique.mockResolvedValue(tenantRow);
    const other = await service.update(
      'tenant-1',
      { isActive: false },
      { ...superAdmin, tenantId: 'tenant-2' },
    );
    const own = await service.update(
      'tenant-1',
      { isActive: true },
      { ...superAdmin, tenantId: 'tenant-1' },
    );
    expect(other.id).toBe('tenant-1');
    expect(own.id).toBe('tenant-1');
    expect(mockSystemPrisma.tenant.update).toHaveBeenCalledTimes(2);
  });

  describe('authorization epoch (AUT-1518)', () => {
    const updatedRow = {
      ...tenantRow,
      _count: { memberships: 2 },
    };

    beforeEach(() => {
      mockSystemPrisma.tenant.updateMany.mockClear();
      mockSystemPrisma.tenant.update.mockResolvedValue(updatedRow);
      mockSystemPrisma.tenant.findUnique.mockResolvedValue(tenantRow);
    });

    it('does not advance the epoch on a name-only change', async () => {
      await service.update('tenant-2', { name: 'Renamed' }, superAdmin);
      expect(mockSystemPrisma.tenant.updateMany).not.toHaveBeenCalled();
    });

    it('does not advance the epoch when isActive is unchanged', async () => {
      await service.update(
        'tenant-2',
        { name: 'Renamed', isActive: true },
        superAdmin,
      );
      expect(mockSystemPrisma.tenant.updateMany).not.toHaveBeenCalled();
    });

    it('advances the epoch when isActive changes', async () => {
      await service.update('tenant-2', { isActive: false }, superAdmin);
      expect(mockSystemPrisma.tenant.updateMany).toHaveBeenCalledWith({
        where: { id: 'tenant-2' },
        data: { authorization_epoch: { increment: 1 } },
      });
    });
  });

  describe('slug already taken (AUT-1508)', () => {
    const p2002 = () =>
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
      });

    it('create names the existing tenant and suggests a free slug', async () => {
      mockSystemPrisma.$transaction.mockRejectedValue(p2002());
      mockSystemPrisma.tenant.findFirst.mockResolvedValue({
        name: 'Default Workshop',
      });
      mockSystemPrisma.tenant.findMany.mockResolvedValue([
        { slug: 'default-workshop-2' },
      ]);

      await expect(
        service.create(
          { name: 'Second', slug: ' Default-Workshop ' },
          superAdmin,
        ),
      ).rejects.toMatchObject({
        status: 409,
        response: {
          code: 'PLATFORM_TENANT_SLUG_TAKEN',
          existingTenantName: 'Default Workshop',
          suggestedSlug: 'default-workshop-3',
        },
      });
      expect(mockSystemPrisma.tenant.findFirst).toHaveBeenCalledWith({
        where: { slug: 'default-workshop' },
        select: { name: true },
      });
    });

    it('update excludes the edited tenant from the lookup', async () => {
      mockSystemPrisma.$transaction.mockRejectedValue(p2002());
      mockSystemPrisma.tenant.findFirst.mockResolvedValue({ name: 'Other' });
      mockSystemPrisma.tenant.findMany.mockResolvedValue([]);

      await expect(
        service.update('tenant-1', { slug: 'other' }, superAdmin),
      ).rejects.toMatchObject({
        response: {
          code: 'PLATFORM_TENANT_SLUG_TAKEN',
          suggestedSlug: 'other-2',
        },
      });
      expect(mockSystemPrisma.tenant.findFirst).toHaveBeenCalledWith({
        where: { slug: 'other', id: { not: 'tenant-1' } },
        select: { name: true },
      });
    });
  });

  describe('platform history (AUT-1511)', () => {
    const updatedRow = { ...tenantRow, is_active: false };

    it('records who changed what on the target tenant when deactivating and reactivating', async () => {
      mockSystemPrisma.tenant.findUnique
        .mockResolvedValueOnce(tenantRow)
        .mockResolvedValueOnce(updatedRow);
      mockSystemPrisma.tenant.update
        .mockResolvedValueOnce(updatedRow)
        .mockResolvedValueOnce(tenantRow);

      await service.update('tenant-2', { isActive: false }, superAdmin);
      await service.update('tenant-2', { isActive: true }, superAdmin);

      expect(mockSystemPrisma.auditLog.create).toHaveBeenCalledTimes(2);
      const [first, second] = mockSystemPrisma.auditLog.create.mock.calls.map(
        ([arg]) => arg.data,
      );
      expect(first).toMatchObject({
        tenant_id: 'tenant-2',
        entity_type: 'Tenant',
        entity_id: 'tenant-2',
        action: 'UPDATE',
        actor_user_id: 'root-user',
        changed_fields: ['isActive'],
        before: { isActive: true },
        after: { isActive: false },
      });
      expect(second).toMatchObject({
        changed_fields: ['isActive'],
        before: { isActive: false },
        after: { isActive: true },
      });
    });

    it('records no row when the update changes nothing', async () => {
      mockSystemPrisma.tenant.findUnique.mockResolvedValue(tenantRow);
      mockSystemPrisma.tenant.update.mockResolvedValue(tenantRow);

      await service.update('tenant-2', { name: 'North Branch' }, superAdmin);

      expect(mockSystemPrisma.auditLog.create).not.toHaveBeenCalled();
    });

    it('lists the history of the target tenant newest first with field changes', async () => {
      mockSystemPrisma.auditLog.findMany.mockResolvedValue([
        {
          id: 'log-1',
          action: 'UPDATE',
          actor_user_id: 'root-user',
          occurred_at: new Date('2026-12-08T08:00:00.000Z'),
          before: { isActive: true },
          after: { isActive: false },
          changed_fields: ['isActive'],
        },
        {
          id: 'log-0',
          action: 'CREATE',
          actor_user_id: 'root-user',
          occurred_at: new Date('2026-12-01T08:00:00.000Z'),
          before: null,
          after: { name: 'North Branch', isActive: true },
          changed_fields: [],
        },
      ]);

      mockSystemPrisma.user.findMany.mockResolvedValue([
        { firebaseUid: 'root-user', email: 'root@example.com' },
      ]);

      const result = await service.findHistory('tenant-2');

      expect(mockSystemPrisma.auditLog.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: 'tenant-2',
            entity_type: 'Tenant',
            entity_id: 'tenant-2',
          },
          orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }],
        }),
      );
      expect(result.data[0]).toMatchObject({
        id: 'log-1',
        actorEmail: 'root@example.com',
        changes: [{ field: 'isActive', before: 'true', after: 'false' }],
      });
      expect(result.data[1].changes).toEqual([
        { field: 'name', before: null, after: '"North Branch"' },
        { field: 'isActive', before: null, after: 'true' },
      ]);
    });

    it('returns an empty history for a tenant without entries', async () => {
      mockSystemPrisma.auditLog.findMany.mockResolvedValue([]);

      await expect(service.findHistory('tenant-2')).resolves.toEqual({
        data: [],
      });
    });
  });

  describe('tenant access revocation event (S28)', () => {
    const baseTenant = {
      id: 'tenant-2',
      name: 'North Branch',
      slug: 'north-branch',
      is_active: true,
      custom_fields_enabled: false,
      public_api_write_enabled: false,
      counter_collective_billing_enabled: false,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
      _count: { memberships: 1 },
    };

    it('emits TENANT_ACCESS_REVOKED_EVENT once when deactivating an active tenant', async () => {
      mockSystemPrisma.tenant.findUnique.mockResolvedValueOnce(baseTenant);
      mockSystemPrisma.tenant.update.mockResolvedValueOnce({
        ...baseTenant,
        is_active: false,
      });

      await service.update('tenant-2', { isActive: false }, superAdmin);

      expect(mockEvents.emitAsync).toHaveBeenCalledTimes(1);
      expect(mockEvents.emitAsync).toHaveBeenCalledWith(
        TENANT_ACCESS_REVOKED_EVENT,
        { tenantId: 'tenant-2' },
      );
    });

    it.each([
      ['renaming an active tenant', true, { name: 'South Branch' }],
      ['deactivating an already-inactive tenant', false, { isActive: false }],
    ])(
      'does not emit TENANT_ACCESS_REVOKED_EVENT when %s',
      async (_, wasActive, dto) => {
        mockSystemPrisma.tenant.findUnique.mockResolvedValueOnce({
          ...baseTenant,
          is_active: wasActive,
        });
        mockSystemPrisma.tenant.update.mockResolvedValueOnce({
          ...baseTenant,
          is_active: wasActive,
        });

        await service.update('tenant-2', dto, superAdmin);

        expect(mockEvents.emitAsync).not.toHaveBeenCalled();
      },
    );
  });
});
