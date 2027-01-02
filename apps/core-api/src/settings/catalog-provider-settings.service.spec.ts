import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  type ExecutionContext,
  ForbiddenException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CatalogOemConcernCode } from '@prisma/client';
import { SANDBOX_CATALOG_ADAPTER_IDS } from '../catalog/catalog-adapter-ids.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CatalogProviderSettingsController } from './catalog-provider-settings.controller.js';
import { CatalogProviderSettingsService } from './catalog-provider-settings.service.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';

const tenantId = 'tenant-1';

const mockPrisma = {
  catalogProviderSettings: {
    findFirst: vi.fn(),
    findFirstOrThrow: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  catalogOemConcern: {
    updateMany: vi.fn(),
    upsert: vi.fn(),
    findMany: vi.fn(),
    findFirst: vi.fn(),
  },
  catalogOemConcernMake: {
    findMany: vi.fn(),
    deleteMany: vi.fn(),
    upsert: vi.fn(),
  },
  laborCategory: {
    findFirst: vi.fn(),
  },
  brand: {
    findMany: vi.fn(),
  },
  $transaction: vi.fn(),
};

const mockTenantContext = {
  getTenantId: vi.fn().mockResolvedValue(tenantId),
};

describe('CatalogProviderSettingsService', () => {
  let service: CatalogProviderSettingsService;

  beforeEach(() => {
    vi.resetAllMocks();
    mockTenantContext.getTenantId.mockResolvedValue(tenantId);
    mockPrisma.$transaction.mockImplementation(
      async (callback: (tx: typeof mockPrisma) => Promise<unknown>) =>
        callback(mockPrisma),
    );
    service = new CatalogProviderSettingsService(
      mockPrisma as unknown as PrismaService,
      mockTenantContext as unknown as TenantContextService,
    );
  });

  it('returns seeded defaults and OEM concerns on GET', async () => {
    mockPrisma.catalogOemConcern.upsert.mockResolvedValue({});
    mockPrisma.catalogProviderSettings.findFirst.mockResolvedValue({
      id: 'settings-1',
      tenant_id: tenantId,
      default_identity_adapter_id: null,
      default_parts_aftermarket_adapter_id:
        SANDBOX_CATALOG_ADAPTER_IDS.AFTERMARKET_PARTS,
      default_labor_aftermarket_adapter_id:
        SANDBOX_CATALOG_ADAPTER_IDS.AFTERMARKET_LABOR,
      default_labor_category_id: null,
      defaultLaborCategory: null,
      aw_minutes: 6,
      identity_credentials_secret_ref: null,
      parts_aftermarket_credentials_secret_ref: 'secret-ref',
      labor_aftermarket_credentials_secret_ref: null,
      updatedAt: new Date('2026-08-28T00:00:00.000Z'),
    });
    mockPrisma.catalogOemConcern.findMany.mockResolvedValue([
      {
        id: 'concern-stellantis',
        tenant_id: tenantId,
        code: 'STELLANTIS',
        parts_adapter_id: SANDBOX_CATALOG_ADAPTER_IDS.OEM_STELLANTIS_PARTS,
        labor_adapter_id: SANDBOX_CATALOG_ADAPTER_IDS.OEM_STELLANTIS_LABOR,
        parts_credentials_secret_ref: null,
        labor_credentials_secret_ref: null,
        aw_minutes: 5,
        memberMakes: [
          { brand: { id: 10, name: 'Peugeot' } },
          { brand: { id: 11, name: 'Citroën' } },
        ],
      },
    ]);

    const result = await service.getSettings();

    expect(result.awMinutes).toBe(6);
    expect(result.hasPartsAftermarketCredential).toBe(true);
    expect(result.oemConcerns).toHaveLength(1);
    expect(result.oemConcerns[0]).toMatchObject({
      code: 'STELLANTIS',
      awMinutes: 5,
    });
    expect(result.oemConcerns[0].memberMakes).toEqual([
      { id: 11, name: 'Citroën' },
      { id: 10, name: 'Peugeot' },
    ]);
  });

  it('creates singleton settings with sandbox defaults when missing', async () => {
    mockPrisma.catalogOemConcern.upsert.mockResolvedValue({});
    mockPrisma.catalogProviderSettings.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'settings-new',
        tenant_id: tenantId,
        default_identity_adapter_id: null,
        default_parts_aftermarket_adapter_id:
          SANDBOX_CATALOG_ADAPTER_IDS.AFTERMARKET_PARTS,
        default_labor_aftermarket_adapter_id:
          SANDBOX_CATALOG_ADAPTER_IDS.AFTERMARKET_LABOR,
        default_labor_category_id: null,
        defaultLaborCategory: null,
        aw_minutes: 6,
        identity_credentials_secret_ref: null,
        parts_aftermarket_credentials_secret_ref: null,
        labor_aftermarket_credentials_secret_ref: null,
        updatedAt: new Date('2026-08-28T00:00:00.000Z'),
      });
    mockPrisma.catalogProviderSettings.create.mockResolvedValue({
      id: 'settings-new',
      tenant_id: tenantId,
      default_identity_adapter_id: null,
      default_parts_aftermarket_adapter_id:
        SANDBOX_CATALOG_ADAPTER_IDS.AFTERMARKET_PARTS,
      default_labor_aftermarket_adapter_id:
        SANDBOX_CATALOG_ADAPTER_IDS.AFTERMARKET_LABOR,
      default_labor_category_id: null,
      defaultLaborCategory: null,
      aw_minutes: 6,
      identity_credentials_secret_ref: null,
      parts_aftermarket_credentials_secret_ref: null,
      labor_aftermarket_credentials_secret_ref: null,
      updatedAt: new Date('2026-08-28T00:00:00.000Z'),
    });
    mockPrisma.catalogOemConcern.findMany.mockResolvedValue([]);

    await service.getSettings();

    expect(mockPrisma.catalogProviderSettings.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tenant_id: tenantId,
          aw_minutes: 6,
        }),
      }),
    );
  });

  it('rejects default labor category without hourly rate', async () => {
    mockPrisma.catalogOemConcern.upsert.mockResolvedValue({});
    mockPrisma.laborCategory.findFirst.mockResolvedValue({
      id: 'cat-1',
      default_hourly_rate: null,
    });

    await expect(
      service.updateSettings({ defaultLaborCategoryId: 'cat-1' }),
    ).rejects.toThrow(UnprocessableEntityException);
  });

  it('syncs Stellantis member makes on PATCH', async () => {
    mockPrisma.catalogOemConcern.upsert.mockResolvedValue({});
    mockPrisma.catalogProviderSettings.findFirst.mockResolvedValue({
      id: 'settings-1',
      tenant_id: tenantId,
      default_identity_adapter_id: null,
      default_parts_aftermarket_adapter_id:
        SANDBOX_CATALOG_ADAPTER_IDS.AFTERMARKET_PARTS,
      default_labor_aftermarket_adapter_id:
        SANDBOX_CATALOG_ADAPTER_IDS.AFTERMARKET_LABOR,
      default_labor_category_id: null,
      defaultLaborCategory: null,
      aw_minutes: 6,
      identity_credentials_secret_ref: null,
      parts_aftermarket_credentials_secret_ref: null,
      labor_aftermarket_credentials_secret_ref: null,
      updatedAt: new Date('2026-08-28T00:00:00.000Z'),
    });
    mockPrisma.brand.findMany.mockResolvedValue([
      { id: 10, isVehicleMake: true, name: 'Peugeot' },
      { id: 11, isVehicleMake: true, name: 'Citroën' },
    ]);
    mockPrisma.catalogOemConcernMake.findMany.mockResolvedValue([]);
    mockPrisma.catalogOemConcern.findFirst.mockResolvedValue({
      id: 'concern-stellantis',
    });
    mockPrisma.catalogProviderSettings.findFirstOrThrow.mockResolvedValue({
      id: 'settings-1',
      tenant_id: tenantId,
      default_identity_adapter_id: null,
      default_parts_aftermarket_adapter_id:
        SANDBOX_CATALOG_ADAPTER_IDS.AFTERMARKET_PARTS,
      default_labor_aftermarket_adapter_id:
        SANDBOX_CATALOG_ADAPTER_IDS.AFTERMARKET_LABOR,
      default_labor_category_id: null,
      defaultLaborCategory: null,
      aw_minutes: 6,
      identity_credentials_secret_ref: null,
      parts_aftermarket_credentials_secret_ref: null,
      labor_aftermarket_credentials_secret_ref: null,
      updatedAt: new Date('2026-08-28T00:00:00.000Z'),
    });
    mockPrisma.catalogOemConcern.findMany.mockResolvedValue([
      {
        id: 'concern-stellantis',
        tenant_id: tenantId,
        code: 'STELLANTIS' as CatalogOemConcernCode,
        parts_adapter_id: SANDBOX_CATALOG_ADAPTER_IDS.OEM_STELLANTIS_PARTS,
        labor_adapter_id: SANDBOX_CATALOG_ADAPTER_IDS.OEM_STELLANTIS_LABOR,
        parts_credentials_secret_ref: null,
        labor_credentials_secret_ref: null,
        memberMakes: [
          { brand: { id: 10, name: 'Peugeot' } },
          { brand: { id: 11, name: 'Citroën' } },
        ],
      },
    ]);

    await service.updateSettings({
      oemConcerns: [
        {
          code: 'STELLANTIS',
          memberBrandIds: [10, 11],
        },
      ],
    });

    expect(mockPrisma.catalogOemConcernMake.deleteMany).toHaveBeenCalledWith({
      where: {
        tenant_id: tenantId,
        concern_id: 'concern-stellantis',
        brand_id: { notIn: [10, 11] },
      },
    });
    expect(mockPrisma.catalogOemConcernMake.upsert).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['sets the concern AW minutes', 5],
    ['resets the concern AW minutes to the tenant default', null],
  ])('%s', async (_name, awMinutes) => {
    mockPrisma.catalogProviderSettings.findFirst.mockResolvedValue({
      id: 'settings-1',
      tenant_id: tenantId,
      defaultLaborCategory: null,
      aw_minutes: 6,
    });
    mockPrisma.catalogProviderSettings.findFirstOrThrow.mockResolvedValue({
      id: 'settings-1',
      tenant_id: tenantId,
      defaultLaborCategory: null,
      aw_minutes: 6,
      updatedAt: new Date('2026-08-28T00:00:00.000Z'),
    });
    mockPrisma.catalogOemConcernMake.findMany.mockResolvedValue([]);
    mockPrisma.catalogOemConcern.findFirst.mockResolvedValue({
      id: 'concern-stellantis',
    });
    mockPrisma.catalogOemConcern.findMany.mockResolvedValue([]);

    await service.updateSettings({
      oemConcerns: [{ code: 'STELLANTIS', memberBrandIds: [], awMinutes }],
    });

    expect(mockPrisma.catalogOemConcern.updateMany).toHaveBeenCalledWith({
      where: { id: 'concern-stellantis', tenant_id: tenantId },
      data: { aw_minutes: awMinutes },
    });
  });

  it('rejects assigning a make that belongs to another concern', async () => {
    mockPrisma.catalogOemConcern.upsert.mockResolvedValue({});
    mockPrisma.catalogProviderSettings.findFirst.mockResolvedValue({
      id: 'settings-1',
      tenant_id: tenantId,
      default_identity_adapter_id: null,
      default_parts_aftermarket_adapter_id:
        SANDBOX_CATALOG_ADAPTER_IDS.AFTERMARKET_PARTS,
      default_labor_aftermarket_adapter_id:
        SANDBOX_CATALOG_ADAPTER_IDS.AFTERMARKET_LABOR,
      default_labor_category_id: null,
      defaultLaborCategory: null,
      aw_minutes: 6,
      identity_credentials_secret_ref: null,
      parts_aftermarket_credentials_secret_ref: null,
      labor_aftermarket_credentials_secret_ref: null,
      updatedAt: new Date('2026-08-28T00:00:00.000Z'),
    });
    mockPrisma.brand.findMany.mockResolvedValue([
      { id: 10, isVehicleMake: true, name: 'BMW' },
    ]);
    mockPrisma.catalogOemConcernMake.findMany.mockResolvedValue([
      {
        brand_id: 10,
        concern: { code: 'BMW' },
        brand: { name: 'BMW' },
      },
    ]);

    await expect(
      service.updateSettings({
        oemConcerns: [{ code: 'STELLANTIS', memberBrandIds: [10] }],
      }),
    ).rejects.toThrow(UnprocessableEntityException);
  });

  it('rejects the same brand assigned to two concerns in one PATCH payload', async () => {
    mockPrisma.catalogOemConcern.upsert.mockResolvedValue({});
    mockPrisma.catalogProviderSettings.findFirst.mockResolvedValue({
      id: 'settings-1',
      tenant_id: tenantId,
      default_identity_adapter_id: null,
      default_parts_aftermarket_adapter_id:
        SANDBOX_CATALOG_ADAPTER_IDS.AFTERMARKET_PARTS,
      default_labor_aftermarket_adapter_id:
        SANDBOX_CATALOG_ADAPTER_IDS.AFTERMARKET_LABOR,
      default_labor_category_id: null,
      defaultLaborCategory: null,
      aw_minutes: 6,
      identity_credentials_secret_ref: null,
      parts_aftermarket_credentials_secret_ref: null,
      labor_aftermarket_credentials_secret_ref: null,
      updatedAt: new Date('2026-08-28T00:00:00.000Z'),
    });
    mockPrisma.brand.findMany.mockResolvedValue([
      { id: 10, isVehicleMake: true, name: 'BMW' },
    ]);
    mockPrisma.catalogOemConcernMake.findMany.mockResolvedValue([]);

    await expect(
      service.updateSettings({
        oemConcerns: [
          { code: 'BMW', memberBrandIds: [10] },
          { code: 'STELLANTIS', memberBrandIds: [10] },
        ],
      }),
    ).rejects.toThrow(UnprocessableEntityException);

    expect(mockPrisma.catalogOemConcernMake.upsert).not.toHaveBeenCalled();
  });

  it('rejects duplicate concern code entries in one PATCH payload', async () => {
    mockPrisma.catalogOemConcern.upsert.mockResolvedValue({});
    mockPrisma.catalogProviderSettings.findFirst.mockResolvedValue({
      id: 'settings-1',
      tenant_id: tenantId,
      default_identity_adapter_id: null,
      default_parts_aftermarket_adapter_id:
        SANDBOX_CATALOG_ADAPTER_IDS.AFTERMARKET_PARTS,
      default_labor_aftermarket_adapter_id:
        SANDBOX_CATALOG_ADAPTER_IDS.AFTERMARKET_LABOR,
      default_labor_category_id: null,
      defaultLaborCategory: null,
      aw_minutes: 6,
      identity_credentials_secret_ref: null,
      parts_aftermarket_credentials_secret_ref: null,
      labor_aftermarket_credentials_secret_ref: null,
      updatedAt: new Date('2026-08-28T00:00:00.000Z'),
    });
    mockPrisma.brand.findMany.mockResolvedValue([
      { id: 10, isVehicleMake: true, name: 'Peugeot' },
    ]);
    mockPrisma.catalogOemConcernMake.findMany.mockResolvedValue([]);

    await expect(
      service.updateSettings({
        oemConcerns: [
          { code: 'STELLANTIS', memberBrandIds: [10] },
          { code: 'STELLANTIS', memberBrandIds: [10] },
        ],
      }),
    ).rejects.toThrow(UnprocessableEntityException);

    expect(mockPrisma.catalogOemConcernMake.upsert).not.toHaveBeenCalled();
  });

  it('rejects unknown labor category id', async () => {
    mockPrisma.catalogOemConcern.upsert.mockResolvedValue({});
    mockPrisma.laborCategory.findFirst.mockResolvedValue(null);

    await expect(
      service.updateSettings({
        defaultLaborCategoryId: '00000000-0000-0000-0000-000000000099',
      }),
    ).rejects.toThrow(BadRequestException);
  });
});

describe('CatalogProviderSettingsService adapter ids (AUT-2603)', () => {
  const service = new CatalogProviderSettingsService(
    mockPrisma as unknown as PrismaService,
    mockTenantContext as unknown as TenantContextService,
  );
  const row = {
    id: 'settings-1',
    tenant_id: tenantId,
    default_identity_adapter_id: null,
    default_parts_aftermarket_adapter_id: null,
    default_labor_aftermarket_adapter_id: null,
    default_labor_category_id: null,
    defaultLaborCategory: null,
    aw_minutes: 6,
    identity_credentials_secret_ref: null,
    parts_aftermarket_credentials_secret_ref: null,
    labor_aftermarket_credentials_secret_ref: null,
    updatedAt: new Date(),
  };

  beforeEach(() => {
    vi.resetAllMocks();
    mockTenantContext.getTenantId.mockResolvedValue(tenantId);
    mockPrisma.$transaction.mockImplementation(
      async (callback: (tx: typeof mockPrisma) => Promise<unknown>) =>
        callback(mockPrisma),
    );
    mockPrisma.catalogOemConcern.upsert.mockResolvedValue({});
    mockPrisma.catalogOemConcern.findMany.mockResolvedValue([]);
    mockPrisma.catalogProviderSettings.findFirst.mockResolvedValue(row);
    mockPrisma.catalogProviderSettings.findFirstOrThrow.mockResolvedValue(row);
  });

  it.each([
    'defaultIdentityAdapterId',
    'defaultPartsAftermarketAdapterId',
    'defaultLaborAftermarketAdapterId',
  ] as const)(
    'rejects an unknown %s with CATALOG_ADAPTER_UNKNOWN and stores nothing',
    async (field) => {
      const error = await service
        .updateSettings({ [field]: 'does-not-exist' })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'CATALOG_ADAPTER_UNKNOWN',
      });
      expect(mockPrisma.catalogProviderSettings.update).not.toHaveBeenCalled();
    },
  );

  it('stores an empty adapter id as null', async () => {
    await service.updateSettings({ defaultIdentityAdapterId: '' });

    expect(
      mockPrisma.catalogProviderSettings.update.mock.calls[0][0].data,
    ).toEqual({ default_identity_adapter_id: null });
  });

  it('stores a known adapter id, including the identity sandbox adapter', async () => {
    await service.updateSettings({
      defaultIdentityAdapterId: SANDBOX_CATALOG_ADAPTER_IDS.VEHICLE_IDENTITY,
      defaultPartsAftermarketAdapterId:
        SANDBOX_CATALOG_ADAPTER_IDS.AFTERMARKET_PARTS,
    });

    expect(
      mockPrisma.catalogProviderSettings.update.mock.calls[0][0].data,
    ).toEqual({
      default_identity_adapter_id: 'sandbox-vehicle-identity',
      default_parts_aftermarket_adapter_id: 'sandbox-aftermarket-parts',
    });
  });

  it('never outputs a stored unknown adapter id as free text', async () => {
    mockPrisma.catalogProviderSettings.findFirst.mockResolvedValue({
      ...row,
      default_identity_adapter_id: '<script>x</script>',
      default_parts_aftermarket_adapter_id: 'removed-adapter',
      default_labor_aftermarket_adapter_id:
        SANDBOX_CATALOG_ADAPTER_IDS.AFTERMARKET_LABOR,
    });

    const result = await service.getSettings();

    expect(result.defaultIdentityAdapterId).toBeNull();
    expect(result.defaultPartsAftermarketAdapterId).toBeNull();
    expect(result.defaultLaborAftermarketAdapterId).toBe(
      'sandbox-aftermarket-labor',
    );
  });
});

describe('CatalogProviderSettingsService.testConnection', () => {
  const service = new CatalogProviderSettingsService(
    mockPrisma as unknown as PrismaService,
    mockTenantContext as unknown as TenantContextService,
  );

  beforeEach(() => {
    vi.resetAllMocks();
    mockTenantContext.getTenantId.mockResolvedValue(tenantId);
  });

  function stubSettings(overrides: Record<string, unknown>) {
    mockPrisma.catalogProviderSettings.findFirst.mockResolvedValue({
      id: 'settings-1',
      tenant_id: tenantId,
      default_identity_adapter_id: null,
      default_parts_aftermarket_adapter_id:
        SANDBOX_CATALOG_ADAPTER_IDS.AFTERMARKET_PARTS,
      default_labor_aftermarket_adapter_id: 'removed-adapter',
      identity_credentials_secret_ref: 'secret://never-returned',
      defaultLaborCategory: null,
      ...overrides,
    });
  }

  it('reports each slot and scopes the lookup to the tenant without leaking credentials', async () => {
    stubSettings({});

    const result = await service.testConnection();

    expect(
      mockPrisma.catalogProviderSettings.findFirst.mock.calls[0][0].where,
    ).toEqual({ tenant_id: tenantId });
    expect(result.checks).toEqual([
      {
        slot: 'identity',
        adapterId: null,
        status: 'not_configured',
        code: 'not_configured',
      },
      {
        slot: 'partsAftermarket',
        adapterId: SANDBOX_CATALOG_ADAPTER_IDS.AFTERMARKET_PARTS,
        status: 'ok',
        code: 'ok',
      },
      {
        slot: 'laborAftermarket',
        adapterId: null,
        status: 'error',
        code: 'adapter_unknown',
      },
    ]);
    expect(JSON.stringify(result)).not.toContain('secret://');
  });
});

describe('CatalogProviderSettingsController test-connection auth', () => {
  it.each(['SALES', 'TECH', 'ACCOUNTING'])(
    'refuses test-connection for %s',
    async (role) => {
      const resolver = new PermissionResolver({
        tenantMember: {
          findFirst: async () => memberRow(role as LegacyRole),
        },
      } as never);
      const guard = new PermissionGuard(resolver);
      const context = {
        getClass: () => CatalogProviderSettingsController,
        getHandler: () =>
          CatalogProviderSettingsController.prototype.testConnection,
        switchToHttp: () => ({
          getRequest: () => ({
            method: 'POST',
            path: '/api/settings/catalog-providers/test-connection',
            user: { tenantId, userId: 'member-1', role },
          }),
        }),
      } as unknown as ExecutionContext;

      await expect(guard.canActivate(context)).rejects.toThrow(
        ForbiddenException,
      );
    },
  );
});

describe('CatalogProviderSettingsController auth', () => {
  it('refuses settings access after an administrator loses the permission', async () => {
    const resolver = new PermissionResolver({
      tenantMember: {
        findFirst: async () => memberRow('SALES'),
      },
    } as never);
    const guard = new PermissionGuard(resolver);
    const context = {
      getClass: () => CatalogProviderSettingsController,
      getHandler: () => CatalogProviderSettingsController.prototype.getSettings,
      switchToHttp: () => ({
        getRequest: () => ({
          method: 'GET',
          path: '/api/settings/catalog-providers',
          user: { tenantId, userId: 'member-1', role: 'ADMIN' },
        }),
      }),
    } as unknown as ExecutionContext;

    await expect(guard.canActivate(context)).rejects.toThrow(
      ForbiddenException,
    );
  });
});
