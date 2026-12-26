import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { assertTenantAdmin } from '../../site/site.authorization.js';
import { toAccountingProfileResponse } from './accounting-profile.mapper.js';
import { UpdateAccountingProfileDto } from './dto/accounting-profile.dto.js';
import { defaultChartForProfileCode } from './accounting-chart-catalog.js';
import {
  defaultFormatVersionForCountry,
  defaultProfileCodeForCountry,
} from './accounting-profile.codes.js';
import { assertProfileReadyForEnablement } from './accounting-profile-enablement.js';
import {
  buildAccountingProfileUpdateData,
  toProfilePatchInput,
} from './accounting-profile-update-data.js';
import { validateAccountingProfilePatch } from './accounting-profile.validation.js';
import { loadDefaultRevenueGroups } from '../default-revenue-groups.helpers.js';
import { loadCoreCategoryNeeds } from './accounting-profile-readiness.js';
import { REVENUE_GROUPS_REQUIRING_MAPPING } from '../revenue-group.mapper.js';

@Injectable()
export class AccountingProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  /** Who may read is decided by the permission guard: OWNER, ADMIN and ACCOUNTING. */
  async getAccountingProfile(legalEntityId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const entity = await this.findLegalEntity(tenantId, legalEntityId);
    const profile = await this.ensureProfile(
      tenantId,
      entity.id,
      entity.country_iso,
    );
    const revenueGroups = await this.loadRevenueGroups(tenantId);

    return toAccountingProfileResponse(
      profile,
      entity.country_iso,
      revenueGroups,
      await this.loadDefaultRevenueGroupIds(tenantId),
      await loadCoreCategoryNeeds(this.prisma, tenantId, entity.country_iso),
    );
  }

  async updateAccountingProfile(
    legalEntityId: string,
    dto: UpdateAccountingProfileDto,
  ) {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const entity = await this.findLegalEntity(tenantId, legalEntityId);
    const existing = await this.ensureProfile(
      tenantId,
      entity.id,
      entity.country_iso,
    );

    const patch = validateAccountingProfilePatch(toProfilePatchInput(dto), {
      countryIso: entity.country_iso,
      currentProfileCode: existing.profile_code,
      currentChart: existing.chart,
      currentIsEnabled: existing.is_enabled,
      currentSerializerParams: existing.serializer_params,
    });

    const revenueGroups = await this.loadRevenueGroups(tenantId);
    // Checked on every save that keeps the profile enabled, not only on enabling,
    // so an enabled profile cannot be saved into an incomplete state.
    if (patch.isEnabled === true) {
      assertProfileReadyForEnablement(
        existing,
        patch,
        entity.country_iso,
        revenueGroups,
      );
    }

    const updateData = buildAccountingProfileUpdateData(patch);

    const updateResult =
      await this.prisma.legalEntityAccountingProfile.updateMany({
        where: {
          id: existing.id,
          tenant_id: tenantId,
          version: dto.expectedVersion,
        },
        data: updateData,
      });

    if (updateResult.count !== 1) {
      throw new ConflictException(
        `Version conflict: expected ${dto.expectedVersion}, current ${existing.version}.`,
      );
    }

    const updated =
      await this.prisma.legalEntityAccountingProfile.findFirstOrThrow({
        where: { id: existing.id, tenant_id: tenantId },
      });

    return toAccountingProfileResponse(
      updated,
      entity.country_iso,
      revenueGroups,
      await this.loadDefaultRevenueGroupIds(tenantId),
      await loadCoreCategoryNeeds(this.prisma, tenantId, entity.country_iso),
    );
  }

  private async findLegalEntity(tenantId: string, legalEntityId: string) {
    const entity = await this.prisma.legalEntity.findFirst({
      where: { id: legalEntityId, tenant_id: tenantId },
      select: { id: true, country_iso: true },
    });
    if (!entity) {
      throw new NotFoundException('Legal entity not found');
    }
    return entity;
  }

  private async ensureProfile(
    tenantId: string,
    legalEntityId: string,
    countryIso: 'AT' | 'DE',
  ) {
    const existing = await this.prisma.legalEntityAccountingProfile.findFirst({
      where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
    });
    if (existing) {
      return existing;
    }

    const profileCode = defaultProfileCodeForCountry(countryIso);
    return this.prisma.legalEntityAccountingProfile.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
        version: 1,
        is_enabled: false,
        profile_code: profileCode,
        format_version: defaultFormatVersionForCountry(countryIso),
        chart: defaultChartForProfileCode(profileCode),
        mapping_rules: [],
        serializer_params: {},
      },
    });
  }

  /** Default groups of free lines (labor, fee, manual); their lines resolve to `revenue_group:<id>`. */
  private async loadDefaultRevenueGroupIds(tenantId: string) {
    const defaults = await loadDefaultRevenueGroups(this.prisma, tenantId);
    return [defaults.labor, defaults.fee, defaults.manual].flatMap((group) =>
      group ? [group.id] : [],
    );
  }

  private async loadRevenueGroups(tenantId: string) {
    return this.prisma.revenueGroup.findMany({
      where: { tenant_id: tenantId, ...REVENUE_GROUPS_REQUIRING_MAPPING },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        name: true,
        tax_rate: true,
        account_number: true,
      },
    });
  }
}
