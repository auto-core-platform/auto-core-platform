import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type RepairOrderTermsVersion } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  ApproveRepairOrderTermsDto,
  RepairOrderTermsResponseDto,
} from './dto/workshop-repair-order.dto.js';
import { findActorUserId } from './workshop-estimate-scope.js';
import { REPAIR_ORDER_ERROR_CODES } from './workshop-repair-order.errors.js';
import { findCurrentRepairOrderTerms } from './workshop-repair-order-terms.helpers.js';

function toResponse(
  row: RepairOrderTermsVersion | null,
): RepairOrderTermsResponseDto {
  return {
    current: row && {
      version: row.version,
      bodyDe: row.body_de,
      bodyEn: row.body_en,
      approvedAt: row.approved_at,
    },
  };
}

/** AUT-4909: the dealer's own repair order terms per legal entity; ACP ships no legal text. */
@Injectable()
export class WorkshopRepairOrderTermsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async getCurrent(
    legalEntityId: string,
  ): Promise<RepairOrderTermsResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertLegalEntity(tenantId, legalEntityId);
    return toResponse(
      await findCurrentRepairOrderTerms(this.prisma, tenantId, legalEntityId),
    );
  }

  async approve(
    legalEntityId: string,
    dto: ApproveRepairOrderTermsDto,
  ): Promise<RepairOrderTermsResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertLegalEntity(tenantId, legalEntityId);
    const previous = await findCurrentRepairOrderTerms(
      this.prisma,
      tenantId,
      legalEntityId,
    );
    try {
      const created = await this.prisma.repairOrderTermsVersion.create({
        data: {
          tenant_id: tenantId,
          legal_entity_id: legalEntityId,
          version: (previous?.version ?? 0) + 1,
          body_de: dto.bodyDe.trim(),
          body_en: dto.bodyEn.trim(),
          approved_by_user_id: await findActorUserId({
            prisma: this.prisma,
            tenantContext: this.tenantContext,
            tenantId,
          }),
        },
      });
      return toResponse(created);
    } catch (error) {
      // A concurrent approval took the number; the typed text must not be dropped silently.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: REPAIR_ORDER_ERROR_CODES.TERMS_CONFLICT,
          message: 'Someone else saved new terms. Reload and save again.',
        });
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
