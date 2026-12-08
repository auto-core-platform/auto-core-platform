import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { SiteContextService } from '../site/site-context.service.js';
import { standardFullTimeScheduleDays } from './hr-work-schedule.standard-model.js';
import type {
  ScheduleDayInput,
  ScheduleWithDays,
} from './hr-work-schedule.types.js';

@Injectable()
export class HrWorkScheduleSeeder {
  constructor(private readonly siteContext: SiteContextService) {}

  async seedInitialSchedule(
    transaction: Prisma.TransactionClient,
    tenantId: string,
    employeeId: string,
    effectiveFrom: Date,
  ): Promise<ScheduleWithDays> {
    const siteId = await this.resolveDefaultSiteId(transaction);

    return this.createScheduleVersion(
      transaction,
      tenantId,
      employeeId,
      effectiveFrom,
      standardFullTimeScheduleDays(),
      siteId,
    );
  }

  /** The caller's active site, else their first authorized site, else none. */
  private async resolveDefaultSiteId(
    transaction: Prisma.TransactionClient,
  ): Promise<string | null> {
    const activeSite = await this.siteContext.tryGetSite();
    if (activeSite) return activeSite.id;
    const authorized =
      await this.siteContext.listAuthorizedSiteIds(transaction);
    return [...authorized].sort()[0] ?? null;
  }

  private createScheduleVersion(
    transaction: Prisma.TransactionClient,
    tenantId: string,
    employeeId: string,
    effectiveFrom: Date,
    days: ScheduleDayInput[],
    siteId: string | null,
  ): Promise<ScheduleWithDays> {
    return transaction.employeeWorkSchedule.create({
      data: {
        tenant_id: tenantId,
        employee_id: employeeId,
        effective_from: effectiveFrom,
        site_id: siteId,
        days: {
          create: days.map((day) => ({
            weekday: day.weekday,
            is_working: day.is_working,
            start_time: day.start_time,
            end_time: day.end_time,
            break_minutes: day.break_minutes,
          })),
        },
      },
      include: { days: { orderBy: { weekday: 'asc' } } },
    });
  }
}
