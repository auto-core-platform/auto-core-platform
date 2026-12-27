import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { RksvMode } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  isAcpRksvLiveConfigured,
  SETTLEMENT_ERROR_CODES,
} from '../settlement/settlement.constants.js';
import { CreateLegalEntityDto, UpdateLegalEntityDto } from './dto/site.dto.js';
import { toLegalEntityResponse } from './legal-entity.mapper.js';
import { buildLegalEntitySellerUpdateData } from './legal-entity-seller.validation.js';
import { buildLegalEntityProfileUpdateData } from './legal-entity-profile-update.data.js';
import {
  assertIbanFreeForEntity,
  dropPromotedBankAccount,
} from './legal-entity-bank-account.service.js';
import { assertShopSuppliesRevenueGroup } from './shop-supplies-revenue-group.js';
import { assertFiscalModeSavable } from './fiscal-mode.validation.js';
import { assertTenantAdmin } from './site.authorization.js';
import { isForeignKeyViolation } from './site.helpers.js';
import { validateLegalEntityCreateInput } from './site.validator.js';
import { advanceScopeEpoch } from '../auth/scope-epoch.js';
import {
  activeSitesConflict,
  LEGAL_ENTITY_ERROR_CODES,
} from './legal-entity.errors.js';

@Injectable()
export class LegalEntityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  /**
   * OWNER/ADMIN only. Includes inactive rows by default (ruling 53):
   * `GET /api/legal-entities` lists active AND inactive entities unless the
   * caller explicitly passes `includeInactive=false`.
   */
  async listLegalEntities(includeInactive = true) {
    const tenantId = await this.tenantContext.getTenantId();
    const entities = await this.prisma.legalEntity.findMany({
      where: {
        tenant_id: tenantId,
        ...(includeInactive ? {} : { is_active: true }),
      },
      orderBy: { name: 'asc' },
    });

    return entities.map(toLegalEntityResponse);
  }

  async getLegalEntity(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const entity = await this.prisma.legalEntity.findFirst({
      where: { id, tenant_id: tenantId },
    });
    if (!entity) {
      throw new NotFoundException('Legal entity not found');
    }

    return toLegalEntityResponse(entity);
  }

  async createLegalEntity(dto: CreateLegalEntityDto) {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();

    const existing = await this.prisma.legalEntity.findFirst({
      where: { tenant_id: tenantId, name: dto.name.trim() },
      select: { id: true },
    });

    validateLegalEntityCreateInput(dto, existing);

    const entity = await this.prisma.legalEntity.create({
      data: {
        tenant_id: tenantId,
        name: dto.name.trim(),
        country_iso: dto.countryIso,
        is_active: true,
      },
    });

    return toLegalEntityResponse(entity);
  }

  async updateLegalEntity(id: string, dto: UpdateLegalEntityDto) {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const existing = await this.prisma.legalEntity.findFirst({
      where: { id, tenant_id: tenantId },
    });
    if (!existing) {
      throw new NotFoundException('Legal entity not found');
    }

    assertFiscalModeSavable(existing, dto);

    if (
      dto.rksvMode === RksvMode.REQUIRED_ACP_RKSV &&
      existing.rksv_mode !== RksvMode.REQUIRED_ACP_RKSV &&
      !isAcpRksvLiveConfigured()
    ) {
      throw new UnprocessableEntityException({
        code: SETTLEMENT_ERROR_CODES.ACP_RKSV_UNAVAILABLE,
        message: 'ACP RKSV live signing is not configured in this environment.',
      });
    }

    // country_iso is immutable after create (ruling 326)
    if (dto.isActive === false) {
      const updated = await this.prisma.$transaction(async (tx) => {
        // A no-op update takes a row lock, serializing this check with
        // createSite's matching lock before either operation commits.
        const lock = await tx.legalEntity.updateMany({
          where: { id: existing.id, tenant_id: tenantId, is_active: true },
          data: { is_active: true },
        });
        if (lock.count !== 1) {
          throw new ConflictException(
            'Cannot deactivate an inactive or concurrently changed legal entity.',
          );
        }
        const activeSite = await tx.site.findFirst({
          where: { tenant_id: tenantId, legal_entity_id: id, is_active: true },
          select: { id: true },
        });
        if (activeSite) {
          throw activeSitesConflict();
        }
        const row = await tx.legalEntity.update({
          where: { id: existing.id },
          data: { name: dto.name?.trim() ?? existing.name, is_active: false },
        });
        await advanceScopeEpoch(tx, {
          kind: 'tenantAuthorization',
          tenantId,
        });
        return row;
      });

      return toLegalEntityResponse(updated);
    }

    if (dto.name !== undefined) {
      const trimmedName = dto.name.trim();
      const duplicate = await this.prisma.legalEntity.findFirst({
        where: {
          tenant_id: tenantId,
          name: trimmedName,
          id: { not: existing.id },
        },
        select: { id: true },
      });
      if (duplicate) {
        throw new ConflictException({
          code: LEGAL_ENTITY_ERROR_CODES.NAME_TAKEN,
          message:
            'A legal entity with that name already exists in this tenant.',
        });
      }
    }

    await assertShopSuppliesRevenueGroup(
      this.prisma,
      tenantId,
      dto.shopSuppliesRevenueGroup,
    );

    const sellerUpdate = buildLegalEntitySellerUpdateData(existing, dto);
    const newIban = await this.assertChangedIbanFree(
      tenantId,
      existing,
      sellerUpdate.iban,
    );

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.legalEntity.update({
        where: { id: existing.id },
        data: buildLegalEntityProfileUpdateData(existing, dto, sellerUpdate),
      });
      await dropPromotedBankAccount(tx, tenantId, existing.id, newIban);
      if (dto.isActive !== undefined && dto.isActive !== existing.is_active) {
        await advanceScopeEpoch(tx, {
          kind: 'tenantAuthorization',
          tenantId,
        });
      }
      return row;
    });

    return toLegalEntityResponse(updated);
  }

  /** Returns the new main IBAN when it changed; throws 409 when another legal entity owns it. */
  private async assertChangedIbanFree(
    tenantId: string,
    existing: { id: string; iban: string | null },
    iban: string | null | undefined,
  ): Promise<string | null> {
    if (typeof iban !== 'string' || iban === existing.iban) return null;
    await assertIbanFreeForEntity(this.prisma, tenantId, existing.id, iban);
    return iban;
  }

  async deleteLegalEntity(id: string) {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const existing = await this.prisma.legalEntity.findFirst({
      where: { id, tenant_id: tenantId },
      include: {
        documentBrandProfile: { select: { id: true } },
        _count: {
          select: {
            sites: true,
            documentBrandAssets: true,
          },
        },
      },
    });
    if (!existing) {
      throw new NotFoundException('Legal entity not found');
    }

    if (existing._count.sites > 0) {
      throw new ConflictException(
        'Cannot hard-delete a legal entity that has sites. Deactivate the entity instead.',
      );
    }

    if (
      existing.documentBrandProfile !== null ||
      existing._count.documentBrandAssets > 0
    ) {
      throw new ConflictException(
        'Cannot hard-delete a legal entity while document-branding data is retained.',
      );
    }

    try {
      await this.prisma.legalEntity.delete({ where: { id: existing.id } });
    } catch (error) {
      if (isForeignKeyViolation(error)) {
        throw new ConflictException(
          'Legal entity is referenced by other records and cannot be deleted.',
        );
      }
      throw error;
    }
  }

  /**
   * Guard: legal entity deactivation is 422 while any site of the entity is
   * still active (ruling 38).
   */
  async guardLegalEntityDeactivation(tenantId: string, legalEntityId: string) {
    const activeSite = await this.prisma.site.findFirst({
      where: {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
        is_active: true,
      },
      select: { id: true },
    });
    if (activeSite) {
      throw activeSitesConflict();
    }
  }
}
