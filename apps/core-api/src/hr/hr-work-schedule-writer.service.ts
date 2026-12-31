import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockSitesAndAssertActive } from '../site/document-retarget.helpers.js';
import { SiteContextService } from '../site/site-context.service.js';
import { formatLocalDate } from '../workshop/workshop-planner.time.js';
import { WorkshopSettingsService } from '../workshop/workshop-settings.service.js';
import type {
  CreateEmployeeWorkScheduleDto,
  EmployeeWorkScheduleDayDto,
  EmployeeWorkScheduleVersionResponseDto,
  UpdateEmployeeWorkScheduleDto,
} from './dto/hr-work-schedule.dto.js';
import { HrIdentityService } from './hr-identity.service.js';
import {
  assertAuthorizedScheduleSite,
  assertScheduleEmployeeExists,
} from './hr-work-schedule.guards.js';
import {
  toScheduleDateOnly,
  toScheduleVersionResponse,
} from './hr-work-schedule.mapper.js';
import type { ScheduleWithDays } from './hr-work-schedule.types.js';
import {
  assertScheduleDateFree,
  assertScheduleVersionNotStarted,
} from './hr-work-schedule.conflicts.js';
import {
  HrWorkScheduleLeaveConversion,
  type LeaveConversion,
} from './hr-work-schedule.leave-conversion.js';
import { assertValidScheduleDays } from './hr-work-schedule.validation.js';

@Injectable()
export class HrWorkScheduleWriter {
  constructor(
    private readonly prisma: PrismaService,
    private readonly identityService: HrIdentityService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly settingsService: WorkshopSettingsService,
    private readonly leaveConversion: HrWorkScheduleLeaveConversion,
  ) {}

  private async today(tenantId: string, employeeId: string): Promise<Date> {
    const settings = await this.settingsService.readSettings(tenantId, {
      employeeId,
      useActiveSite: true,
    });
    return toScheduleDateOnly(formatLocalDate(new Date(), settings.timezone));
  }

  async createForEmployee(
    employeeId: string,
    dto: CreateEmployeeWorkScheduleDto,
  ): Promise<EmployeeWorkScheduleVersionResponseDto> {
    this.identityService.assertOwnerAdmin();
    assertValidScheduleDays(dto.days);

    const tenantId = await this.tenantContext.getTenantId();
    await assertScheduleEmployeeExists(this.prisma, employeeId, tenantId);
    await assertAuthorizedScheduleSite(this.siteContext, dto.siteId);
    const today = await this.today(tenantId, employeeId);

    try {
      const schedule = await this.prisma.$transaction((transaction) =>
        this.insertScheduleVersion(
          transaction,
          tenantId,
          employeeId,
          dto,
          today,
        ),
      );
      return toScheduleVersionResponse(schedule);
    } catch (error) {
      rethrowScheduleWriteError(error);
    }
  }

  async previewLeaveConversion(
    employeeId: string,
    dto: CreateEmployeeWorkScheduleDto,
    scheduleId?: string,
  ): Promise<LeaveConversion> {
    this.identityService.assertOwnerAdmin();
    assertValidScheduleDays(dto.days);
    const tenantId = await this.tenantContext.getTenantId();
    await assertScheduleEmployeeExists(this.prisma, employeeId, tenantId);
    if (dto.siteId) {
      await assertAuthorizedScheduleSite(this.siteContext, dto.siteId);
    }
    let editId: string | undefined;
    if (scheduleId) {
      const existing = await this.findScheduleOrThrow(
        employeeId,
        scheduleId,
        tenantId,
      );
      if (existing.site_id && existing.site_id !== dto.siteId) {
        await assertAuthorizedScheduleSite(this.siteContext, existing.site_id);
      }
      editId = await this.plannedEditId(tenantId, employeeId, scheduleId, dto);
    }
    return this.leaveConversion.preview(
      tenantId,
      employeeId,
      toScheduleDateOnly(dto.effectiveFrom),
      dto.days.map(toScheduleDayRow),
      editId,
    );
  }

  /** Mirrors `assertPlannedWeekStable`: the id when the PATCH would be checked as a planned version. */
  private async plannedEditId(
    tenantId: string,
    employeeId: string,
    scheduleId: string,
    dto: CreateEmployeeWorkScheduleDto,
  ): Promise<string | undefined> {
    const existing = await this.findScheduleOrThrow(
      employeeId,
      scheduleId,
      tenantId,
    );
    const move = await this.planMove(
      tenantId,
      employeeId,
      existing,
      dto.effectiveFrom,
    );
    const today = move?.today ?? (await this.today(tenantId, employeeId));
    return existing.effective_from <= today && !move ? undefined : existing.id;
  }

  async updateForEmployee(
    employeeId: string,
    scheduleId: string,
    dto: UpdateEmployeeWorkScheduleDto,
  ): Promise<EmployeeWorkScheduleVersionResponseDto> {
    this.identityService.assertOwnerAdmin();
    assertValidScheduleDays(dto.days);

    const tenantId = await this.tenantContext.getTenantId();
    const existing = await this.findWritableSchedule(
      employeeId,
      scheduleId,
      tenantId,
    );
    if (dto.siteId && dto.siteId !== existing.site_id) {
      await assertAuthorizedScheduleSite(this.siteContext, dto.siteId);
    }
    const targetSiteId = dto.siteId ?? existing.site_id;
    const move = await this.planMove(
      tenantId,
      employeeId,
      existing,
      dto.effectiveFrom,
    );
    await this.assertPlannedWeekStable(
      tenantId,
      employeeId,
      existing,
      dto,
      move,
    );

    try {
      const updated = await this.prisma.$transaction((transaction) =>
        this.replaceScheduleVersion(
          transaction,
          tenantId,
          scheduleId,
          dto,
          targetSiteId,
          move,
          employeeId,
        ),
      );
      if (!updated) {
        throw new NotFoundException(`Work schedule ${scheduleId} not found`);
      }
      return toScheduleVersionResponse(updated);
    } catch (error) {
      rethrowScheduleWriteError(error);
    }
  }

  private async insertScheduleVersion(
    transaction: Prisma.TransactionClient,
    tenantId: string,
    employeeId: string,
    dto: CreateEmployeeWorkScheduleDto,
    today: Date,
  ): Promise<ScheduleWithDays> {
    await lockSitesAndAssertActive(transaction, tenantId, [dto.siteId]);
    const effectiveFrom = toScheduleDateOnly(dto.effectiveFrom);
    await assertScheduleDateFree(transaction, {
      tenantId,
      employeeId,
      effectiveFrom,
      today,
    });

    await this.leaveConversion.applyOnCreate(
      transaction,
      tenantId,
      employeeId,
      effectiveFrom,
      dto.days.map(toScheduleDayRow),
    );

    return transaction.employeeWorkSchedule.create({
      data: {
        tenant_id: tenantId,
        employee_id: employeeId,
        site_id: dto.siteId,
        effective_from: effectiveFrom,
        days: { create: dto.days.map(toScheduleDayRow) },
      },
      include: { days: { orderBy: { weekday: 'asc' } } },
    });
  }

  private async replaceScheduleVersion(
    transaction: Prisma.TransactionClient,
    tenantId: string,
    scheduleId: string,
    dto: UpdateEmployeeWorkScheduleDto,
    targetSiteId: string | null,
    move: { effectiveFrom: Date; today: Date } | null,
    employeeId: string,
  ): Promise<ScheduleWithDays | null> {
    if (targetSiteId) {
      await lockSitesAndAssertActive(transaction, tenantId, [targetSiteId]);
    }
    if (move) {
      await assertScheduleDateFree(transaction, {
        tenantId,
        employeeId,
        effectiveFrom: move.effectiveFrom,
        today: move.today,
        excludeScheduleId: scheduleId,
      });
    }
    await updateScheduleHeader(
      transaction,
      tenantId,
      scheduleId,
      dto.siteId,
      move?.effectiveFrom,
    );
    await transaction.employeeWorkScheduleDay.deleteMany({
      where: { tenant_id: tenantId, schedule_id: scheduleId },
    });
    await transaction.employeeWorkScheduleDay.createMany({
      data: dto.days.map((day) => ({
        tenant_id: tenantId,
        schedule_id: scheduleId,
        ...toScheduleDayRow(day),
      })),
    });

    return transaction.employeeWorkSchedule.findFirst({
      where: { id: scheduleId, tenant_id: tenantId },
      include: { days: { orderBy: { weekday: 'asc' } } },
    });
  }

  async deleteForEmployee(
    employeeId: string,
    scheduleId: string,
  ): Promise<void> {
    this.identityService.assertOwnerAdmin();
    const tenantId = await this.tenantContext.getTenantId();
    const existing = await this.findWritableSchedule(
      employeeId,
      scheduleId,
      tenantId,
    );
    assertScheduleVersionNotStarted(
      existing.effective_from,
      await this.today(tenantId, employeeId),
    );
    await this.prisma.employeeWorkSchedule.deleteMany({
      where: { id: scheduleId, tenant_id: tenantId, employee_id: employeeId },
    });
  }

  /** A version that has not started cannot be converted on its date, so it must keep its neighbours' weekly minutes. */
  private async assertPlannedWeekStable(
    tenantId: string,
    employeeId: string,
    existing: ScheduleWithDays,
    dto: UpdateEmployeeWorkScheduleDto,
    move: { effectiveFrom: Date; today: Date } | null,
  ): Promise<void> {
    const today = move?.today ?? (await this.today(tenantId, employeeId));
    if (existing.effective_from <= today && !move) return;
    await this.leaveConversion.assertWeekStable(this.prisma, {
      tenantId,
      employeeId,
      effectiveFrom: move?.effectiveFrom ?? existing.effective_from,
      days: dto.days.map(toScheduleDayRow),
      excludeScheduleId: existing.id,
      checkPredecessor: true,
    });
  }

  /** Only a version that has not started may change its date; returns null when the date stays. */
  private async planMove(
    tenantId: string,
    employeeId: string,
    existing: ScheduleWithDays,
    requested: string | undefined,
  ): Promise<{ effectiveFrom: Date; today: Date } | null> {
    if (!requested) return null;
    const effectiveFrom = toScheduleDateOnly(requested);
    if (effectiveFrom.getTime() === existing.effective_from.getTime()) {
      return null;
    }
    const today = await this.today(tenantId, employeeId);
    assertScheduleVersionNotStarted(existing.effective_from, today);
    return { effectiveFrom, today };
  }

  /** The schedule, if its site is one of the caller's. */
  private async findWritableSchedule(
    employeeId: string,
    scheduleId: string,
    tenantId: string,
  ): Promise<ScheduleWithDays> {
    const existing = await this.findScheduleOrThrow(
      employeeId,
      scheduleId,
      tenantId,
    );
    if (existing.site_id) {
      await assertAuthorizedScheduleSite(this.siteContext, existing.site_id);
    }
    return existing;
  }

  private async findScheduleOrThrow(
    employeeId: string,
    scheduleId: string,
    tenantId: string,
  ): Promise<ScheduleWithDays> {
    const existing = await this.prisma.employeeWorkSchedule.findFirst({
      where: { id: scheduleId, tenant_id: tenantId, employee_id: employeeId },
      include: { days: true },
    });
    if (!existing) {
      throw new NotFoundException(`Work schedule ${scheduleId} not found`);
    }
    return existing;
  }
}

function toScheduleDayRow(day: EmployeeWorkScheduleDayDto) {
  return {
    weekday: day.weekday,
    is_working: day.isWorking,
    start_time: day.startTime ?? null,
    end_time: day.endTime ?? null,
    break_minutes: day.breakMinutes,
  };
}

async function updateScheduleHeader(
  transaction: Prisma.TransactionClient,
  tenantId: string,
  scheduleId: string,
  siteId: string | undefined,
  effectiveFrom: Date | undefined,
): Promise<void> {
  try {
    await transaction.employeeWorkSchedule.update({
      where: { tenant_id_id: { tenant_id: tenantId, id: scheduleId } },
      data: {
        updatedAt: new Date(),
        ...(siteId ? { site_id: siteId } : {}),
        ...(effectiveFrom ? { effective_from: effectiveFrom } : {}),
      },
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2025'
    ) {
      throw new NotFoundException(`Work schedule ${scheduleId} not found`);
    }
    throw error;
  }
}

function rethrowScheduleWriteError(error: unknown): never {
  if (prismaErrorCode(error) === 'P2002') {
    throw new ConflictException(
      'A work schedule already exists for this effectiveFrom.',
    );
  }
  throw error;
}

function prismaErrorCode(error: unknown): unknown {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return error.code;
  }
  if (error && typeof error === 'object' && 'code' in error) {
    return error.code;
  }
  return undefined;
}
