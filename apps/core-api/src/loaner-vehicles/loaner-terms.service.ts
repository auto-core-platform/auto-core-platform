import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type LoanerTermsVersion } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { findActorUserId } from './loaner-actor.helpers.js';
import type {
  LoanerTermsInputDto,
  LoanerTermsVersionDto,
} from './dto/loaner-protocol.dto.js';
import { LoanerVehiclesAuthorization } from './loaner-vehicles.authorization.js';
import { findCurrentTerms, termsLanguage } from './loaner-terms.helpers.js';

function mapVersion(row: LoanerTermsVersion): LoanerTermsVersionDto {
  return {
    version: row.version,
    language: termsLanguage(row.language),
    body: row.body,
    returnPlace: row.return_place,
    deductibleCents: row.deductible_cents,
    fineProcessingCents: row.fine_processing_cents,
    fuelSurchargeCents: row.fuel_surcharge_cents,
    freeKm: row.free_km,
    pricePerKmCents: row.price_per_km_cents,
    accidentPhone: row.accident_phone,
    countriesAbroad: row.countries_abroad,
    vignette: row.vignette,
    casco: row.casco,
    approvedAt: row.approved_at,
  };
}

/** AUT-3992: the loan terms of a legal entity; every approval is a new, unchangeable version. */
@Injectable()
export class LoanerTermsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly authorization: LoanerVehiclesAuthorization,
  ) {}

  async getCurrent(legalEntityId: string) {
    this.authorization.assertReadAccess();
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertLegalEntity(tenantId, legalEntityId);
    const current = await findCurrentTerms(
      this.prisma,
      tenantId,
      legalEntityId,
    );
    return { current: current ? mapVersion(current) : null };
  }

  async approve(dto: LoanerTermsInputDto) {
    this.authorization.assertWriteAccess();
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertLegalEntity(tenantId, dto.legalEntityId);
    const userId = await findActorUserId(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const previous = await findCurrentTerms(
      this.prisma,
      tenantId,
      dto.legalEntityId,
    );
    try {
      const created = await this.prisma.loanerTermsVersion.create({
        data: {
          tenant_id: tenantId,
          legal_entity_id: dto.legalEntityId,
          version: (previous?.version ?? 0) + 1,
          language: dto.language,
          body: dto.body,
          // Omitted optional values are stored as NULL.
          return_place: dto.returnPlace,
          deductible_cents: dto.deductibleCents,
          fine_processing_cents: dto.fineProcessingCents,
          fuel_surcharge_cents: dto.fuelSurchargeCents,
          free_km: dto.freeKm,
          price_per_km_cents: dto.pricePerKmCents,
          accident_phone: dto.accidentPhone,
          countries_abroad: dto.countriesAbroad,
          vignette: dto.vignette,
          casco: dto.casco,
          approved_by_user_id: userId,
        },
      });
      return { current: mapVersion(created) };
    } catch (error) {
      // A concurrent approval took the number; the caller reloads and tries again.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return this.getCurrent(dto.legalEntityId);
      }
      throw error;
    }
  }

  private async assertLegalEntity(tenantId: string, legalEntityId: string) {
    const entity = await this.prisma.legalEntity.findFirst({
      where: { tenant_id: tenantId, id: legalEntityId },
      select: { id: true },
    });
    if (!entity) {
      throw new NotFoundException(`Legal entity ${legalEntityId} not found`);
    }
  }
}
