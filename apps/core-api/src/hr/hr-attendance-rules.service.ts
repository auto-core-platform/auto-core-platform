import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  parseLocalDate,
  zonedWallClockToUtc,
} from '../workshop/workshop-planner.time.js';
import type { QueryHrAttendanceDto } from './dto/hr-attendance.dto.js';
import type {
  AttendanceEmployeeHintsDto,
  AttendanceRulesResponseDto,
  UpdateAttendanceRulesDto,
} from './dto/hr-attendance-rules.dto.js';
import {
  addDays,
  evaluateAttendanceHints,
  weekStartOf,
} from './hr-attendance-hints.js';
import {
  countryDefaultRules,
  resolveRules,
  type AttendanceRules,
} from './hr-attendance-rules.js';
import {
  EFFECTIVE_ATTENDANCE_WHERE,
  employeeNotFound,
  loadAttendanceTimezone,
} from './hr-attendance-sequence.js';
import type { SummaryEvent } from './hr-attendance-summary.js';
import { HrIdentityService } from './hr-identity.service.js';
import {
  HrSiteScopeService,
  type EmployeeIdFilter,
} from './hr-site-scope.service.js';
import { loadLeaveCountry } from './hr-leave.entitlement.js';
import { toDateOnlyString } from './hr-work-schedule.mapper.js';

const MAX_RANGE_DAYS = 31;

function dayStartUtc(day: string, timezone: string): Date {
  const { year, month, day: date } = parseLocalDate(day);
  return zonedWallClockToUtc(timezone, year, month, date, 0, 0);
}

/** Omitted profiles stay, `null` removes the stored one (country default). */
function mergeProfiles(
  current: unknown,
  dto: UpdateAttendanceRulesDto,
): Record<string, unknown> {
  const stored = { ...((current ?? {}) as Record<string, unknown>) };
  for (const profile of ['adult', 'youth'] as const) {
    const value = dto[profile];
    if (value === null) delete stored[profile];
    else if (value !== undefined) stored[profile] = { ...value };
  }
  return stored;
}

async function saveYouthDates(
  tx: Prisma.TransactionClient,
  tenantId: string,
  entries: NonNullable<UpdateAttendanceRulesDto['youthEmployees']>,
): Promise<void> {
  for (const { employeeId, youthUntil } of entries) {
    const { count } = await tx.employee.updateMany({
      where: { id: employeeId, tenant_id: tenantId },
      data: {
        youth_until: youthUntil ? new Date(`${youthUntil}T00:00:00Z`) : null,
      },
    });
    if (count === 0) throw employeeNotFound(employeeId);
  }
}

/** AUT-3010: working time limits of the tenant and the hints derived from the punches. Never blocks a punch. */
@Injectable()
export class HrAttendanceRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly identity: HrIdentityService,
    private readonly tenantContext: TenantContextService,
    private readonly siteScope: HrSiteScopeService,
  ) {}

  private async loadRules(
    tenantId: string,
  ): Promise<{ country: string; rules: AttendanceRules }> {
    const [tenant, country] = await Promise.all([
      this.prisma.tenant.findUnique({
        where: { id: tenantId },
        select: { attendance_rules: true },
      }),
      loadLeaveCountry(this.prisma, tenantId),
    ]);
    return {
      country,
      rules: resolveRules(tenant?.attendance_rules, country),
    };
  }

  async getRules(): Promise<AttendanceRulesResponseDto> {
    this.identity.assertTenantAdminRole();
    const tenantId = await this.tenantContext.getTenantId();
    const [{ country, rules }, youths] = await Promise.all([
      this.loadRules(tenantId),
      this.prisma.employee.findMany({
        where: {
          tenant_id: tenantId,
          id: await this.siteScope.employeeFilter(),
          youth_until: { not: null },
        },
        select: { id: true, youth_until: true },
      }),
    ]);
    const defaults = countryDefaultRules(country);
    return {
      country,
      adult: rules.adult,
      youth: rules.youth,
      adultDefault: defaults.adult,
      youthDefault: defaults.youth,
      youthEmployees: youths.map((employee) => ({
        employeeId: employee.id,
        youthUntil: toDateOnlyString(employee.youth_until!),
      })),
    };
  }

  /** Omitted fields stay; a `null` profile returns to the country default. */
  async updateRules(
    dto: UpdateAttendanceRulesDto,
  ): Promise<AttendanceRulesResponseDto> {
    this.identity.assertTenantAdminRole();
    const tenantId = await this.tenantContext.getTenantId();
    await this.siteScope.assertEmployees(
      (dto.youthEmployees ?? []).map(({ employeeId }) => employeeId),
      employeeNotFound,
    );
    await this.prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: tenantId },
        select: { attendance_rules: true },
      });
      const stored = mergeProfiles(tenant?.attendance_rules, dto);
      await tx.tenant.update({
        where: { id: tenantId },
        data: { attendance_rules: stored as Prisma.InputJsonObject },
      });
      await saveYouthDates(tx, tenantId, dto.youthEmployees ?? []);
    });
    return this.getRules();
  }

  async getHints(
    query: QueryHrAttendanceDto,
  ): Promise<AttendanceEmployeeHintsDto[]> {
    this.identity.assertAttendanceReportReader();
    const tenantId = await this.tenantContext.getTenantId();
    if (query.employeeId) {
      const found = await this.prisma.employee.findFirst({
        where: { id: query.employeeId, tenant_id: tenantId },
        select: { id: true },
      });
      if (!found) throw employeeNotFound(query.employeeId);
      await this.siteScope.assertEmployee(query.employeeId, employeeNotFound);
    }
    const rows = await this.computeHints(
      tenantId,
      query,
      await this.siteScope.employeeFilter(query.employeeId),
    );
    if (this.identity.seesAttendanceDetails()) return rows;
    // The payroll files only need the break limit; the other limits can tell that someone is a youth (AUT-3018).
    return rows.map((row) => ({
      ...row,
      hints: row.hints.filter((hint) => hint.kind === 'BREAK'),
      weeks: [],
    }));
  }

  async getMyHints(
    query: QueryHrAttendanceDto,
  ): Promise<AttendanceEmployeeHintsDto[]> {
    const me = await this.identity.resolveMe();
    const tenantId = await this.tenantContext.getTenantId();
    return this.computeHints(
      tenantId,
      { from: query.from, to: query.to, employeeId: me.id },
      me.id,
    );
  }

  private async computeHints(
    tenantId: string,
    { from, to, employeeId }: QueryHrAttendanceDto,
    employees: EmployeeIdFilter,
  ): Promise<AttendanceEmployeeHintsDto[]> {
    assertRange(from, to);
    const [{ rules }, timezone] = await Promise.all([
      this.loadRules(tenantId),
      loadAttendanceTimezone(this.prisma, tenantId, employeeId),
    ]);
    const weeksBack = Math.max(
      1,
      rules.adult.averageWeeks ?? 1,
      rules.youth.averageWeeks ?? 1,
    );
    // Two days of margin around the weeks for the rest before the first and the end of the last shift.
    const start = addDays(weekStartOf(from), -7 * (weeksBack - 1) - 2);
    const end = addDays(weekStartOf(to), 7 + 2);
    const rows = await this.prisma.attendanceEvent.findMany({
      where: {
        tenant_id: tenantId,
        employee_id: employees,
        occurred_at: {
          gte: dayStartUtc(start, timezone),
          lt: dayStartUtc(end, timezone),
        },
        ...EFFECTIVE_ATTENDANCE_WHERE,
      },
      orderBy: [{ occurred_at: 'asc' }, { createdAt: 'asc' }],
      select: { employee_id: true, type: true, occurred_at: true },
    });
    const byEmployee = new Map<string, SummaryEvent[]>();
    for (const row of rows) {
      const list = byEmployee.get(row.employee_id) ?? [];
      list.push({ type: row.type, occurredAt: row.occurred_at });
      byEmployee.set(row.employee_id, list);
    }
    const youths = await this.prisma.employee.findMany({
      where: {
        tenant_id: tenantId,
        id: { in: [...byEmployee.keys()] },
        youth_until: { not: null },
      },
      select: { id: true, youth_until: true },
    });
    const youthUntil = new Map(
      youths.map((e) => [e.id, toDateOnlyString(e.youth_until!)]),
    );
    const now = new Date();
    return [...byEmployee.entries()]
      .map(([id, events]) => {
        const until = youthUntil.get(id);
        return {
          employeeId: id,
          ...evaluateAttendanceHints(events, {
            from,
            to,
            now,
            timezone,
            rulesFor: (day) =>
              until && day < until ? rules.youth : rules.adult,
          }),
        };
      })
      .filter((row) => row.hints.length > 0 || row.weeks.length > 0);
  }
}

function assertRange(from: string, to: string): void {
  const days =
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86_400_000 +
    1;
  if (!(days >= 1 && days <= MAX_RANGE_DAYS)) {
    throw new BadRequestException(
      `Date range must be 1 to ${MAX_RANGE_DAYS} days`,
    );
  }
}
