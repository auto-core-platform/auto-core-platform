import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AccountingExportReadinessService } from './accounting-export/accounting-export-readiness.service.js';
import { AccountingProfileService } from './accounting-profile/accounting-profile.service.js';
import { REVENUE_GROUPS_REQUIRING_MAPPING } from './revenue-group.mapper.js';

const TENANT = 'tenant-1';
const EXPECTED_WHERE = {
  tenant_id: TENANT,
  OR: [{ is_active: true }, { catalog_items: { some: {} } }],
};

const tenantContext = {
  getTenantId: jest.fn().mockResolvedValue(TENANT),
  getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
} as unknown as TenantContextService;

describe('revenue groups requiring an accounting mapping (AUT-2169)', () => {
  it('keeps a deactivated group required while articles still use it', () => {
    expect(REVENUE_GROUPS_REQUIRING_MAPPING.OR).toEqual([
      { is_active: true },
      { catalog_items: { some: {} } },
    ]);
  });

  it('profile loader requires active groups and deactivated groups still on articles', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = {
      legalEntity: {
        findFirst: jest.fn().mockResolvedValue({ id: 'le-1', country_iso: 'AT' }),
      },
      legalEntityAccountingProfile: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'p-1',
          is_enabled: false,
          profile_code: 'AT_BMD',
          format_version: 1,
          chart: 'AT_EKR',
          mapping_rules: [],
          serializer_params: {},
        }),
      },
      revenueGroup: { findMany },
    };
    const service = new AccountingProfileService(
      prisma as unknown as PrismaService,
      tenantContext,
    );
    await service.getAccountingProfile('le-1');
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: EXPECTED_WHERE }),
    );
  });

  it('export readiness loader applies the same scope', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = {
      legalEntity: {
        findFirst: jest.fn().mockResolvedValue({ country_iso: 'AT' }),
      },
      revenueGroup: { findMany },
    };
    const service = new AccountingExportReadinessService(
      prisma as unknown as PrismaService,
      tenantContext,
    );
    await (
      service as unknown as {
        loadProfileGaps: (t: string, l: string, s: object) => Promise<unknown>;
      }
    ).loadProfileGaps(TENANT, 'le-1', { profile: null });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: EXPECTED_WHERE }),
    );
  });
});
