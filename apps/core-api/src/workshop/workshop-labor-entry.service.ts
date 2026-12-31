import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditLogAction } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  loadSequenceWindow,
  requireNote,
} from '../hr/hr-attendance-sequence.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  CorrectWorkshopLaborEntryDto,
  WorkshopLaborEntryDto,
} from './dto/workshop-labor-entry.dto.js';
import {
  isOutsideAttendance,
  resolveCorrectedInterval,
} from './workshop-labor-entry.helpers.js';

const ENTRY_SELECT = {
  id: true,
  employee_id: true,
  started_at: true,
  ended_at: true,
  pause_reason: true,
  employee: { select: { name: true } },
} as const;

/** Clocked time of one task for the office: list with a "check" flag and a logged correction (AUT-3001). */
@Injectable()
export class WorkshopLaborEntryService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
    private readonly siteContext: SiteContextService,
  ) {}

  async list(
    orderId: string,
    taskId: string,
  ): Promise<WorkshopLaborEntryDto[]> {
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertTask(tenantId, orderId, taskId);
    const entries = await this.prisma.laborEntry.findMany({
      where: { tenant_id: tenantId, workshop_task_id: taskId },
      select: ENTRY_SELECT,
      orderBy: { started_at: 'asc' },
    });
    const now = new Date();
    const attendanceByEmployee = new Map<
      string,
      Awaited<ReturnType<typeof loadSequenceWindow>>
    >();
    for (const entry of entries) {
      if (attendanceByEmployee.has(entry.employee_id)) continue;
      const earliest = entries
        .filter((e) => e.employee_id === entry.employee_id)
        .reduce((min, e) => (e.started_at < min ? e.started_at : min), now);
      attendanceByEmployee.set(
        entry.employee_id,
        await loadSequenceWindow(
          this.prisma,
          tenantId,
          entry.employee_id,
          earliest,
        ),
      );
    }
    return entries.map((entry) => ({
      id: entry.id,
      employeeId: entry.employee_id,
      employeeName: entry.employee.name,
      startedAt: entry.started_at.toISOString(),
      endedAt: entry.ended_at?.toISOString() ?? null,
      pauseReason: entry.pause_reason,
      needsReview: isOutsideAttendance(
        { startedAt: entry.started_at, endedAt: entry.ended_at },
        attendanceByEmployee.get(entry.employee_id) ?? [],
        now,
      ),
    }));
  }

  async correct(
    orderId: string,
    taskId: string,
    entryId: string,
    dto: CorrectWorkshopLaborEntryDto,
  ): Promise<WorkshopLaborEntryDto> {
    const reason = requireNote(dto.reason);
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertTask(tenantId, orderId, taskId);
    await this.prisma.$transaction(async (tx) => {
      const entry = await tx.laborEntry.findFirst({
        where: { id: entryId, tenant_id: tenantId, workshop_task_id: taskId },
        select: ENTRY_SELECT,
      });
      if (!entry) {
        throw new NotFoundException('Labor entry not found');
      }
      if (entry.ended_at === null) {
        throw new ConflictException(
          'Time is still running; end it before correcting',
        );
      }
      const next = resolveCorrectedInterval(
        { startedAt: entry.started_at },
        dto,
        new Date(),
      );
      await tx.laborEntry.updateMany({
        where: { id: entry.id, tenant_id: tenantId },
        data: { started_at: next.startedAt, ended_at: next.endedAt },
      });
      await this.audit.recordTenantMutation(
        {
          entityType: 'LaborEntryCorrection',
          entityId: entry.id,
          action: AuditLogAction.UPDATE,
          source: 'LABOR_ENTRY_CORRECT',
          before: {
            started_at: entry.started_at.toISOString(),
            ended_at: entry.ended_at.toISOString(),
            pause_reason: entry.pause_reason,
          },
          after: {
            started_at: next.startedAt.toISOString(),
            ended_at: next.endedAt.toISOString(),
            pause_reason: entry.pause_reason,
            correction_reason: reason,
          },
        },
        tx,
      );
    });
    const list = await this.list(orderId, taskId);
    const updated = list.find((entry) => entry.id === entryId);
    if (!updated) {
      throw new NotFoundException('Labor entry not found');
    }
    return updated;
  }

  private async assertTask(
    tenantId: string,
    orderId: string,
    taskId: string,
  ): Promise<void> {
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const task = await this.prisma.workshopTask.findFirst({
      where: {
        id: taskId,
        tenant_id: tenantId,
        workshop_order_id: orderId,
        workshop_order: { site_id: { in: authorizedSiteIds } },
      },
      select: { id: true },
    });
    if (!task) {
      throw new NotFoundException('Task not found');
    }
  }
}
