import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditLogAction } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type {
  CallReasonResponseDto,
  RecordCallReasonDto,
} from './follow-up.dto.js';

/**
 * Stores why a customer without phone consent is called about a Gewährleistung case (AUT-3688): an audit entry on
 * the sale with reason, time and member, written before the number becomes clickable.
 */
@Injectable()
export class FollowUpCallReasonService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteAccess: SiteContextService,
    private readonly audit: AuditService,
  ) {}

  async record(dto: RecordCallReasonDto): Promise<CallReasonResponseDto> {
    const [tenantId, siteIds] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteAccess.listAuthorizedSiteIds(),
    ]);
    const sale = await this.prisma.vehicleSale.findFirst({
      where: {
        id: dto.sale_id,
        tenant_id: tenantId,
        site_id: { in: siteIds },
      },
      select: { id: true, customer_id: true },
    });
    if (!sale) {
      throw new NotFoundException({
        code: 'VEHICLE_SALE_NOT_FOUND',
        message: 'Vehicle sale not found.',
      });
    }
    const recordedAt = new Date().toISOString();
    await this.audit.recordTenantMutation({
      entityType: 'VehicleSale',
      entityId: sale.id,
      action: AuditLogAction.UPDATE,
      actorUserId: this.tenantContext.getAuthenticatedUser()?.userId ?? null,
      source: 'gewaehrleistung.call-reason',
      after: {
        call_reason: dto.reason,
        customer_id: sale.customer_id,
        called_without_consent_at: recordedAt,
      },
    });
    return { reason: dto.reason, recorded_at: recordedAt };
  }
}
