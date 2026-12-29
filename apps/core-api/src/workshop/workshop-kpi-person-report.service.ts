import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { recordSettingsAudit } from '../settings/settings-audit.js';
import type {
  PersonReportBasis,
  UpdateWorkshopKpiPersonReportDto,
  WorkshopKpiPersonReportResponseDto,
} from './dto/workshop-kpi-person-report.dto.js';

const SETTING_SELECT = {
  person_report_enabled_at: true,
  person_report_enabled_by: true,
  person_report_basis: true,
} as const;

/** AUT-3975: the tenant switch for per-person workshop KPIs. */
@Injectable()
export class WorkshopKpiPersonReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
  ) {}

  async get(): Promise<WorkshopKpiPersonReportResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const [tenant, entities] = await Promise.all([
      this.prisma.tenant.findFirst({
        where: { id: tenantId },
        select: SETTING_SELECT,
      }),
      this.prisma.legalEntity.findMany({
        where: { tenant_id: tenantId, is_active: true },
        select: { country_iso: true },
      }),
    ]);
    if (!tenant) throw new NotFoundException('Tenant not found');
    // The signed-in user's id is the identity provider's uid.
    const uid = tenant.person_report_enabled_by;
    const user = uid
      ? await this.prisma.user.findFirst({
          where: {
            firebaseUid: uid,
            memberships: { some: { tenant_id: tenantId } },
          },
          select: { firstName: true, lastName: true, email: true },
        })
      : null;
    return {
      enabled: tenant.person_report_enabled_at != null,
      basis: tenant.person_report_basis as PersonReportBasis | null,
      enabled_at: tenant.person_report_enabled_at?.toISOString() ?? null,
      enabled_by_name: user
        ? [user.firstName, user.lastName].filter(Boolean).join(' ') ||
          user.email
        : null,
      countries: [...new Set(entities.map((entity) => entity.country_iso))],
    };
  }

  async update(
    dto: UpdateWorkshopKpiPersonReportDto,
  ): Promise<WorkshopKpiPersonReportResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const actorUserId = this.tenantContext.getAuthenticatedUser()?.userId;
    if (!actorUserId) throw new NotFoundException('User not found');
    const data = dto.enabled
      ? {
          person_report_enabled_at: new Date(),
          person_report_enabled_by: actorUserId,
          person_report_basis: dto.basis,
        }
      : {
          person_report_enabled_at: null,
          person_report_enabled_by: null,
          person_report_basis: null,
        };
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.tenant.findFirst({
        where: { id: tenantId },
        select: SETTING_SELECT,
      });
      await tx.tenant.update({ where: { id: tenantId }, data });
      await recordSettingsAudit(
        this.audit,
        tx,
        { entityType: 'Tenant', source: 'workshop-kpi-person-report' },
        {
          entityId: tenantId,
          actorUserId,
          action: 'UPDATE',
          before: before ?? undefined,
          after: data,
        },
      );
    });
    return this.get();
  }
}
