import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, WorkshopHoliday, WorkshopHolidaySource } from '@prisma/client';
import {
  NO_HOLIDAY_CHANGE,
  WorkshopHolidayChangeHooks,
  addHolidayChanges,
} from './workshop-holiday-change-hooks.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { isCalendarDateString } from '../common/validation/calendar-date.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  CreateWorkshopHolidayDto,
  CreateWorkshopHolidayResponseDto,
  HolidayLeaveRecalcDto,
  ImportWorkshopHolidaysDto,
  ImportWorkshopHolidaysResponseDto,
  UpdateWorkshopHolidayDto,
  WorkshopHolidayDto,
} from './dto/workshop-holiday.dto.js';
import {
  OPENHOLIDAYS_FETCH,
  OpenHolidaysTimeoutError,
  OpenHolidaysUnavailableError,
  fetchPublicHolidays,
  type OpenHolidaysFetch,
  type PublicHolidayDay,
} from './openholidays.client.js';
import { isOpenWindowValid } from './workshop-hours.defaults.js';
import { WorkshopSettingsService } from './workshop-settings.service.js';
import { isMovedImport, planHolidayImport } from './workshop-holiday-import.js';
import { formatLocalDate } from './workshop-planner.time.js';

export const WORKSHOP_HOLIDAY_DATE_TAKEN_CODE = 'WORKSHOP_HOLIDAY_DATE_TAKEN';
const HOLIDAY_RANGE_INVALID_CODE = 'HOLIDAY_RANGE_INVALID';
const HOLIDAY_RANGE_TOO_LARGE_CODE = 'HOLIDAY_RANGE_TOO_LARGE';
const HOLIDAY_RANGE_MAX_YEARS = 10;

type HolidayCalendarFields = Pick<
  WorkshopHoliday,
  'observed_on' | 'repeats_annually' | 'is_closed'
>;

type HolidayCollisionRow = {
  id: string;
  observed_on: Date;
  repeats_annually: boolean;
};

export function toUtcDateOnly(isoDate: string): Date {
  if (!isCalendarDateString(isoDate)) {
    throw new BadRequestException({
      code: 'DATE_INVALID',
      message: 'observedOn must be a valid calendar date (YYYY-MM-DD).',
    });
  }
  return new Date(`${isoDate}T00:00:00.000Z`);
}

export function formatUtcDateOnly(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export function calendarDateQuery(
  value: unknown,
  field: string,
): string | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (Array.isArray(value) || typeof value !== 'string') {
    throw new BadRequestException(
      `${field} must be a single YYYY-MM-DD string`,
    );
  }
  return value.slice(0, 10);
}

/**
 * Occurrences of a yearly holiday inside `from`..`to` (inclusive). Feb 29 only
 * occurs in leap years: no Feb 29 is invented for other years.
 */
export function yearlyOccurrencesInRange(
  original: Date,
  from: string,
  to: string,
): string[] {
  const month = original.getUTCMonth() + 1;
  const day = original.getUTCDate();
  const lastYear = Number(to.slice(0, 4));
  const occurrences: string[] = [];
  for (let year = Number(from.slice(0, 4)); year <= lastYear; year++) {
    const candidate = new Date(Date.UTC(year, month - 1, day));
    if (candidate.getUTCMonth() + 1 !== month) {
      continue;
    }
    const iso = formatUtcDateOnly(candidate);
    if (iso >= from && iso <= to) {
      occurrences.push(iso);
    }
  }
  return occurrences;
}

export function monthDayKey(value: Date): string {
  return `${value.getUTCMonth() + 1}-${value.getUTCDate()}`;
}

export function findHolidayCollision<T extends HolidayCollisionRow>(
  existing: T[],
  candidate: { observedOn: Date; repeatsAnnually: boolean },
  excludeId?: string,
): T | undefined {
  const candidateKey = monthDayKey(candidate.observedOn);
  const candidateDate = formatUtcDateOnly(candidate.observedOn);

  return existing.find((row) => {
    if (excludeId && row.id === excludeId) {
      return false;
    }
    const rowDate = formatUtcDateOnly(row.observed_on);
    const rowKey = monthDayKey(row.observed_on);
    if (!row.repeats_annually && !candidate.repeatsAnnually) {
      return rowDate === candidateDate;
    }
    return rowKey === candidateKey;
  });
}

export function holidayCollides(
  existing: HolidayCollisionRow[],
  candidate: { observedOn: Date; repeatsAnnually: boolean },
  excludeId?: string,
): boolean {
  return findHolidayCollision(existing, candidate, excludeId) !== undefined;
}

/** `dd.MM.yyyy` of a date-only value, as the workshop reads it. */
function formatDisplayDate(value: Date): string {
  const [year, month, day] = formatUtcDateOnly(value).split('-');
  return `${day}.${month}.${year}`;
}

@Injectable()
export class WorkshopHolidayService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly settingsService: WorkshopSettingsService,
    @Inject(OPENHOLIDAYS_FETCH)
    private readonly openHolidaysFetch: OpenHolidaysFetch,
    private readonly changeHooks: WorkshopHolidayChangeHooks,
  ) {}

  async listHolidays(
    from?: string,
    to?: string,
  ): Promise<{ data: WorkshopHolidayDto[] }> {
    const [tenantId, siteId] = await this.getActiveScope();
    const settings = await this.settingsService.getSettingsForSite(
      tenantId,
      siteId,
    );
    const range = this.resolveListRange(settings.timezone, from, to);

    const rows = await this.prisma.workshopHoliday.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        OR: [
          {
            repeats_annually: false,
            observed_on: {
              gte: toUtcDateOnly(range.from),
              lte: toUtcDateOnly(range.to),
            },
          },
          { repeats_annually: true },
        ],
      },
      orderBy: [{ observed_on: 'asc' }, { name: 'asc' }],
    });

    // Without from/to (settings table) rows stay as stored: one per holiday.
    const data = rows
      .flatMap((row) =>
        range.explicit ? this.projectRow(row, range) : [this.toDto(row)],
      )
      .sort(
        (a, b) =>
          a.observedOn.localeCompare(b.observedOn) ||
          a.name.localeCompare(b.name),
      );
    return { data };
  }

  /** One DTO per occurrence in range; yearly rows carry `originalDate`. */
  private projectRow(
    row: WorkshopHoliday,
    range: { from: string; to: string },
  ): WorkshopHolidayDto[] {
    const dto = this.toDto(row);
    if (!row.repeats_annually) {
      return [dto];
    }
    return yearlyOccurrencesInRange(row.observed_on, range.from, range.to).map(
      (observedOn) => ({ ...dto, observedOn, originalDate: dto.observedOn }),
    );
  }

  async createHoliday(
    dto: CreateWorkshopHolidayDto,
  ): Promise<CreateWorkshopHolidayResponseDto> {
    this.assertTenantAdminAccess();
    const isClosed = dto.isClosed ?? true;
    this.assertHolidayWindow(isClosed, dto.openTime, dto.closeTime);

    const [tenantId, siteId] = await this.getActiveScope();
    const observedOn = toUtcDateOnly(dto.observedOn.slice(0, 10));
    const repeatsAnnually = dto.repeatsAnnually ?? false;

    await this.assertNoCollision(tenantId, siteId, {
      observedOn,
      repeatsAnnually,
    });

    const created = await this.prisma.workshopHoliday.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        name: dto.name.trim(),
        observed_on: observedOn,
        repeats_annually: repeatsAnnually,
        is_closed: isClosed,
        open_time: isClosed ? null : (dto.openTime ?? null),
        close_time: isClosed ? null : (dto.closeTime ?? null),
        source: WorkshopHolidaySource.MANUAL,
      },
    });
    const leaveRecalc = await this.recalcLeaves(observedOn, repeatsAnnually);

    return { ...this.toDto(created), leaveRecalc };
  }

  async updateHoliday(
    id: string,
    dto: UpdateWorkshopHolidayDto,
  ): Promise<CreateWorkshopHolidayResponseDto> {
    this.assertTenantAdminAccess();
    const [tenantId, siteId] = await this.getActiveScope();
    const existing = await this.prisma.workshopHoliday.findFirst({
      where: { id, tenant_id: tenantId, site_id: siteId },
    });
    if (!existing) {
      throw new NotFoundException(`Holiday ${id} not found`);
    }

    const isClosed = dto.isClosed ?? existing.is_closed;
    const openTime =
      dto.openTime === undefined ? existing.open_time : dto.openTime;
    const closeTime =
      dto.closeTime === undefined ? existing.close_time : dto.closeTime;
    this.assertHolidayWindow(
      isClosed,
      openTime ?? undefined,
      closeTime ?? undefined,
    );

    const observedOn = dto.observedOn
      ? toUtcDateOnly(dto.observedOn.slice(0, 10))
      : existing.observed_on;
    const repeatsAnnually = dto.repeatsAnnually ?? existing.repeats_annually;

    await this.assertNoCollision(
      tenantId,
      existing.site_id,
      { observedOn, repeatsAnnually },
      existing.id,
    );

    // AUT-3436: a moved imported day is an own entry; its old date stays free.
    const movedImport = isMovedImport(existing, {
      observed_on: observedOn,
      repeats_annually: repeatsAnnually,
    });

    const updated = await this.prisma.$transaction(async (tx) => {
      if (movedImport) {
        await this.dismissDate(tx, existing.site_id, existing.observed_on);
      }
      return tx.workshopHoliday.update({
        where: { id: existing.id },
        data: {
          name: dto.name?.trim() ?? existing.name,
          observed_on: observedOn,
          repeats_annually: repeatsAnnually,
          is_closed: isClosed,
          open_time: isClosed ? null : openTime,
          close_time: isClosed ? null : closeTime,
          ...(movedImport
            ? { source: WorkshopHolidaySource.MANUAL, external_id: null }
            : {}),
        },
      });
    });

    const leaveRecalc = await this.recalcEditedHoliday(existing, {
      observed_on: observedOn,
      repeats_annually: repeatsAnnually,
      is_closed: isClosed,
    });

    return { ...this.toDto(updated), leaveRecalc };
  }

  async deleteHoliday(id: string): Promise<HolidayLeaveRecalcDto> {
    this.assertTenantAdminAccess();
    const [tenantId, siteId] = await this.getActiveScope();
    const existing = await this.prisma.workshopHoliday.findFirst({
      where: { id, tenant_id: tenantId, site_id: siteId },
    });
    const deleted = await this.prisma.$transaction(async (tx) => {
      if (existing?.source === WorkshopHolidaySource.IMPORTED) {
        await this.dismissDate(tx, siteId, existing.observed_on);
      }
      return tx.workshopHoliday.deleteMany({
        where: { id, tenant_id: tenantId, site_id: siteId },
      });
    });
    if (deleted.count === 0 || !existing) {
      throw new NotFoundException(`Holiday ${id} not found`);
    }
    return this.recalcLeaves(existing.observed_on, existing.repeats_annually);
  }

  async importPublicHolidays(
    dto: ImportWorkshopHolidaysDto,
  ): Promise<ImportWorkshopHolidaysResponseDto> {
    this.assertTenantAdminAccess();
    const [tenantId, siteId] = await this.getActiveScope();
    const settings = await this.settingsService.getSettingsForSite(
      tenantId,
      siteId,
    );
    const yearFrom = this.calendarYear(settings.timezone);
    const yearTo = yearFrom + 1;
    const countryIsoCode = dto.countryIsoCode ?? settings.holiday_country_iso;
    const subdivisionCode =
      dto.subdivisionCode === undefined
        ? settings.holiday_subdivision_code
        : dto.subdivisionCode;

    let days: PublicHolidayDay[];
    try {
      days = await fetchPublicHolidays(
        {
          countryIsoCode,
          subdivisionCode,
          validFrom: `${yearFrom}-01-01`,
          validTo: `${yearTo}-12-31`,
        },
        this.openHolidaysFetch,
      );
    } catch (error) {
      if (
        error instanceof OpenHolidaysTimeoutError ||
        error instanceof OpenHolidaysUnavailableError
      ) {
        throw new BadGatewayException(error.message);
      }
      throw error;
    }

    const existing = await this.prisma.workshopHoliday.findMany({
      where: { tenant_id: tenantId, site_id: siteId },
    });
    const manualRows = existing.filter(
      (row) => row.source === WorkshopHolidaySource.MANUAL,
    );
    const today = formatLocalDate(new Date(), settings.timezone);
    const plan = planHolidayImport({
      days,
      existing,
      dismissedDates: settings.holiday_dismissed_dates,
      today,
      isOwnDay: (observedOn) =>
        holidayCollides(manualRows, {
          observedOn: toUtcDateOnly(observedOn),
          repeatsAnnually: false,
        }),
    });

    await this.prisma.$transaction(async (tx) => {
      if (plan.removeIds.length > 0) {
        await tx.workshopHoliday.deleteMany({
          where: {
            tenant_id: tenantId,
            site_id: siteId,
            id: { in: plan.removeIds },
          },
        });
      }
      for (const { id, day } of plan.refresh) {
        await tx.workshopHoliday.update({
          where: { id },
          data: {
            name: day.name,
            external_id: day.externalId,
            source: WorkshopHolidaySource.IMPORTED,
          },
        });
      }
      for (const day of plan.create) {
        await tx.workshopHoliday.create({
          data: {
            tenant_id: tenantId,
            site_id: siteId,
            name: day.name,
            observed_on: toUtcDateOnly(day.observedOn),
            repeats_annually: false,
            is_closed: true,
            source: WorkshopHolidaySource.IMPORTED,
            external_id: day.externalId,
          },
        });
      }
    });

    const recalc = await this.changeHooks.notify(today, `${yearTo}-12-31`);

    return {
      imported: plan.create.length,
      removed: plan.removeIds.length,
      skipped: plan.skipped,
      yearFrom,
      yearTo,
      ...recalc,
    };
  }

  /**
   * Re-charges vacation that contains the changed holiday date. A repeating
   * holiday re-charges from the start of the current year onwards; earlier,
   * already settled years stay as booked.
   */
  private async recalcLeaves(
    observedOn: Date,
    repeatsAnnually: boolean,
  ): Promise<HolidayLeaveRecalcDto> {
    if (repeatsAnnually) {
      return this.changeHooks.notify(`${new Date().getUTCFullYear()}-01-01`);
    }
    const day = formatUtcDateOnly(observedOn);
    return this.changeHooks.notify(day, day);
  }

  /**
   * An edit counts as removing the old entry and adding the new one (AUT-3434).
   * Name and opening times do not change what vacation is charged.
   */
  private async recalcEditedHoliday(
    before: HolidayCalendarFields,
    after: HolidayCalendarFields,
  ): Promise<HolidayLeaveRecalcDto> {
    const sameDay =
      formatUtcDateOnly(before.observed_on) ===
      formatUtcDateOnly(after.observed_on);
    const sameRepeat = before.repeats_annually === after.repeats_annually;
    if (sameDay && sameRepeat && before.is_closed === after.is_closed) {
      return { ...NO_HOLIDAY_CHANGE };
    }
    const removed = await this.recalcLeaves(
      before.observed_on,
      before.repeats_annually,
    );
    // Two yearly entries cover the same range, whatever their day.
    if (sameRepeat && (after.repeats_annually || sameDay)) {
      return removed;
    }
    const added = await this.recalcLeaves(
      after.observed_on,
      after.repeats_annually,
    );
    return addHolidayChanges(removed, added);
  }

  /** Remembers a removed imported day so that no import brings it back. */
  private async dismissDate(
    tx: Pick<Prisma.TransactionClient, 'site'>,
    siteId: string,
    observedOn: Date,
  ): Promise<void> {
    await tx.site.update({
      where: { id: siteId },
      data: {
        holiday_dismissed_dates: { push: formatUtcDateOnly(observedOn) },
      },
    });
  }

  private async assertNoCollision(
    tenantId: string,
    siteId: string,
    candidate: { observedOn: Date; repeatsAnnually: boolean },
    excludeId?: string,
  ): Promise<void> {
    const existing = await this.prisma.workshopHoliday.findMany({
      where: { tenant_id: tenantId, site_id: siteId },
      select: {
        id: true,
        name: true,
        observed_on: true,
        repeats_annually: true,
      },
    });
    const collision = findHolidayCollision(existing, candidate, excludeId);
    if (collision) {
      const existingDate = formatDisplayDate(collision.observed_on);
      throw new ConflictException({
        code: WORKSHOP_HOLIDAY_DATE_TAKEN_CODE,
        message: `Holiday "${collision.name}" already exists on ${existingDate}`,
        existingName: collision.name,
        existingDate,
      });
    }
  }

  private async getActiveScope(): Promise<[string, string]> {
    return Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
  }

  private assertHolidayWindow(
    isClosed: boolean,
    openTime?: string | null,
    closeTime?: string | null,
  ): void {
    if (isClosed) {
      return;
    }
    if (!openTime || !closeTime || !isOpenWindowValid(openTime, closeTime)) {
      throw new BadRequestException(
        'Short holidays require openTime and closeTime with closeTime after openTime',
      );
    }
  }

  private calendarYear(timeZone: string): number {
    return Number(
      new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
      }).format(new Date()),
    );
  }

  private resolveListRange(
    timeZone: string,
    from?: string,
    to?: string,
  ): { from: string; to: string; explicit: boolean } {
    const fromDate = calendarDateQuery(from, 'from');
    const toDate = calendarDateQuery(to, 'to');
    if (fromDate && toDate) {
      if (fromDate > toDate) {
        throw new BadRequestException({
          code: HOLIDAY_RANGE_INVALID_CODE,
          message: 'from must not be after to',
        });
      }
      if (
        Number(toDate.slice(0, 4)) - Number(fromDate.slice(0, 4)) >
        HOLIDAY_RANGE_MAX_YEARS
      ) {
        throw new BadRequestException({
          code: HOLIDAY_RANGE_TOO_LARGE_CODE,
          message: `range must not exceed ${HOLIDAY_RANGE_MAX_YEARS} years`,
        });
      }
      return { from: fromDate, to: toDate, explicit: true };
    }
    const year = this.calendarYear(timeZone);
    return { from: `${year}-01-01`, to: `${year + 1}-12-31`, explicit: false };
  }

  private assertTenantAdminAccess(): void {
    const user = this.tenantContext.getAuthenticatedUser();
    if (!user || (user.role !== 'ADMIN' && user.role !== 'OWNER')) {
      throw new ForbiddenException('Tenant admin access is required.');
    }
  }

  private toDto(row: WorkshopHoliday): WorkshopHolidayDto {
    return {
      id: row.id,
      name: row.name,
      observedOn: formatUtcDateOnly(row.observed_on),
      repeatsAnnually: row.repeats_annually,
      isClosed: row.is_closed,
      openTime: row.open_time,
      closeTime: row.close_time,
      source: row.source,
    };
  }
}
