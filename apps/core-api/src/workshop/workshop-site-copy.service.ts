import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService as AuthorizedSiteContextService } from '../site/site-context.service.js';
import { CopyHolidaysFromSiteResponseDto } from './dto/workshop-copy-from-site.dto.js';
import { SaveWorkshopSettingsResponseDto } from './dto/workshop-settings.dto.js';
import { recalcChangedClosedWeekdays } from './workshop-closed-weekdays.js';
import {
  NO_HOLIDAY_CHANGE,
  WorkshopHolidayChangeHooks,
  type HolidayChangeResult,
} from './workshop-holiday-change-hooks.js';
import { holidayCollides } from './workshop-holiday.service.js';
import { WorkshopSettingsService } from './workshop-settings.service.js';

/**
 * Copies per-site workshop setup (opening hours incl. slot size, holidays)
 * from another site into the active site (AUT-2155). Tenant admins only; the
 * source must be a site the caller is authorized for, never a caller-given
 * list.
 */
@Injectable()
export class WorkshopSiteCopyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly authorizedSites: AuthorizedSiteContextService,
    private readonly settingsService: WorkshopSettingsService,
    private readonly holidayHooks: WorkshopHolidayChangeHooks,
  ) {}

  async copyOpeningHours(
    sourceSiteId: string,
  ): Promise<SaveWorkshopSettingsResponseDto> {
    const { tenantId, targetSiteId } = await this.resolveScope(sourceSiteId);
    const source = await this.settingsService.getSettingsForSite(
      tenantId,
      sourceSiteId,
    );
    const target = await this.settingsService.getSettingsForSite(
      tenantId,
      targetSiteId,
    );

    await this.prisma.$transaction(async (tx) => {
      await tx.site.update({
        where: { id: target.id },
        data: { slot_minutes: source.slot_minutes },
      });
      for (const hour of source.openingHours) {
        await tx.workshopOpeningHour.updateMany({
          where: {
            tenant_id: tenantId,
            site_id: target.id,
            weekday: hour.weekday,
          },
          data: {
            is_closed: hour.is_closed,
            open_time: hour.open_time,
            close_time: hour.close_time,
          },
        });
      }
    });

    const leaveRecalc = await recalcChangedClosedWeekdays(
      this.holidayHooks,
      target.timezone,
      target.openingHours,
      source.openingHours,
    );

    return { ...(await this.settingsService.getSettings()), leaveRecalc };
  }

  async copyHolidays(
    sourceSiteId: string,
  ): Promise<CopyHolidaysFromSiteResponseDto> {
    const { tenantId, targetSiteId } = await this.resolveScope(sourceSiteId);
    const [sourceRows, targetRows] = await Promise.all([
      this.prisma.workshopHoliday.findMany({
        where: { tenant_id: tenantId, site_id: sourceSiteId },
        orderBy: { observed_on: 'asc' },
      }),
      this.prisma.workshopHoliday.findMany({
        where: { tenant_id: tenantId, site_id: targetSiteId },
        select: { id: true, observed_on: true, repeats_annually: true },
      }),
    ]);

    const known = [...targetRows];
    const toCreate: typeof sourceRows = [];
    for (const row of sourceRows) {
      const candidate = {
        observedOn: row.observed_on,
        repeatsAnnually: row.repeats_annually,
      };
      if (holidayCollides(known, candidate)) {
        continue;
      }
      known.push({
        id: row.id,
        observed_on: row.observed_on,
        repeats_annually: row.repeats_annually,
      });
      toCreate.push(row);
    }

    if (toCreate.length > 0) {
      await this.prisma.workshopHoliday.createMany({
        data: toCreate.map((row) => ({
          tenant_id: tenantId,
          site_id: targetSiteId,
          name: row.name,
          observed_on: row.observed_on,
          repeats_annually: row.repeats_annually,
          is_closed: row.is_closed,
          open_time: row.open_time,
          close_time: row.close_time,
          source: row.source,
          external_id: row.external_id,
        })),
        skipDuplicates: true,
      });
    }

    const leaveRecalc = await this.recalcCopiedHolidays(toCreate);

    return {
      copied: toCreate.length,
      skipped: sourceRows.length - toCreate.length,
      ...leaveRecalc,
    };
  }

  /**
   * Re-charges vacation from the start of the current year when a copied
   * holiday can fall into it; earlier, settled years stay as booked.
   */
  private async recalcCopiedHolidays(
    copied: { observed_on: Date; repeats_annually: boolean }[],
  ): Promise<HolidayChangeResult> {
    const year = new Date().getUTCFullYear();
    const affectsOpenYears = copied.some(
      (row) => row.repeats_annually || row.observed_on.getUTCFullYear() >= year,
    );
    if (!affectsOpenYears) {
      return { ...NO_HOLIDAY_CHANGE };
    }
    return this.holidayHooks.notify(`${year}-01-01`);
  }

  private async resolveScope(
    sourceSiteId: string,
  ): Promise<{ tenantId: string; targetSiteId: string }> {
    const user = this.tenantContext.getAuthenticatedUser();
    if (!user || (user.role !== 'ADMIN' && user.role !== 'OWNER')) {
      throw new ForbiddenException('Tenant admin access is required.');
    }
    const [tenantId, targetSiteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    if (sourceSiteId === targetSiteId) {
      throw new BadRequestException(
        'The source site must differ from the active site.',
      );
    }
    const authorized = await this.authorizedSites.listAuthorizedSiteIds();
    if (!authorized.includes(sourceSiteId)) {
      throw new ForbiddenException('The source site is not available.');
    }
    return { tenantId, targetSiteId };
  }
}
