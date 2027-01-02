import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { AttendanceEventType } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateAttendanceRulesDto } from './dto/hr-attendance-rules.dto.js';
import { HrAttendanceRulesService } from './hr-attendance-rules.service.js';
import { countryDefaultRules } from './hr-attendance-rules.js';
import { allSitesScope } from './hr-site-scope.spec.support.js';

const TENANT = 'tenant-a';
const EMPLOYEE = '11111111-1111-4111-8111-111111111111';

function setup(options: { country?: string; youthUntil?: string } = {}) {
  const prisma: any = {
    tenant: {
      findUnique: vi.fn().mockResolvedValue({ attendance_rules: null }),
      update: vi.fn(),
    },
    site: {
      findFirst: vi.fn().mockResolvedValue({
        timezone: 'Europe/Vienna',
        legal_entity: { country_iso: options.country ?? 'AT' },
      }),
    },
    employee: {
      findFirst: vi.fn().mockResolvedValue({ id: EMPLOYEE }),
      findMany: vi
        .fn()
        .mockResolvedValue(
          options.youthUntil
            ? [{ id: EMPLOYEE, youth_until: new Date(options.youthUntil) }]
            : [],
        ),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    employeeWorkSchedule: { findFirst: vi.fn().mockResolvedValue(null) },
    attendanceEvent: {
      findMany: vi.fn().mockResolvedValue([
        {
          employee_id: EMPLOYEE,
          type: AttendanceEventType.CLOCK_IN,
          occurred_at: new Date('2026-12-07T06:00:00Z'),
        },
        {
          employee_id: EMPLOYEE,
          type: AttendanceEventType.CLOCK_OUT,
          occurred_at: new Date('2026-12-07T16:00:00Z'),
        },
      ]),
    },
  };
  prisma.$transaction = vi.fn((run: (tx: unknown) => unknown) => run(prisma));
  const identity: any = {
    assertOwnerAdmin: vi.fn(),
    assertTenantAdminRole: vi.fn(),
    assertAttendanceReportReader: vi.fn(),
    seesAttendanceDetails: vi.fn().mockReturnValue(true),
    resolveMe: vi.fn().mockResolvedValue({ id: EMPLOYEE }),
  };
  const context: any = { getTenantId: vi.fn().mockResolvedValue(TENANT) };
  return {
    prisma,
    identity,
    service: new HrAttendanceRulesService(
      prisma,
      identity,
      context,
      allSitesScope(),
    ),
  };
}

const range = { from: '2026-12-07', to: '2026-12-07' };

describe('HrAttendanceRulesService (AUT-3010)', () => {
  it('reads events, employees and settings of its own tenant only', async () => {
    const { prisma, service } = setup();
    await service.getHints({ ...range, employeeId: EMPLOYEE });
    expect(prisma.tenant.findUnique.mock.calls[0][0].where).toEqual({
      id: TENANT,
    });
    expect(
      prisma.attendanceEvent.findMany.mock.calls[0][0].where,
    ).toMatchObject({ tenant_id: TENANT, employee_id: EMPLOYEE });
    expect(prisma.employee.findFirst.mock.calls[0][0].where).toEqual({
      id: EMPLOYEE,
      tenant_id: TENANT,
    });
  });

  it('applies the youth profile until the 18th birthday', async () => {
    const adult = await setup().service.getHints(range);
    expect(adult[0].hints.map((h) => h.kind)).toEqual(['BREAK']);
    const youth = await setup({ youthUntil: '2027-01-01' }).service.getHints(
      range,
    );
    expect(youth[0].hints.map((h) => h.kind)).toEqual(['DAILY_WORK', 'BREAK']);
    const grownUp = await setup({ youthUntil: '2026-12-07' }).service.getHints(
      range,
    );
    expect(grownUp[0].hints.map((h) => h.kind)).toEqual(['BREAK']);
  });

  it('answers the own hints for the linked employee', async () => {
    const { prisma, service } = setup();
    await service.getMyHints(range);
    expect(
      prisma.attendanceEvent.findMany.mock.calls[0][0].where.employee_id,
    ).toBe(EMPLOYEE);
  });

  it('refuses a range over 31 days and an unknown employee', async () => {
    const { prisma, service } = setup();
    await expect(
      service.getHints({ from: '2026-01-01', to: '2026-02-02' }),
    ).rejects.toThrow('31 days');
    prisma.employee.findFirst.mockResolvedValue(null);
    await expect(
      service.getHints({ ...range, employeeId: EMPLOYEE }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('stores changed profiles for the own tenant and removes a reset one', async () => {
    const { prisma, service } = setup();
    prisma.tenant.findUnique.mockResolvedValue({
      attendance_rules: { youth: { dailyMaxMinutes: 500 } },
    });
    const adult = countryDefaultRules('DE').adult;
    await service.updateRules({
      adult,
      youth: null,
      youthEmployees: [{ employeeId: EMPLOYEE, youthUntil: '2027-05-01' }],
    });
    expect(prisma.tenant.update).toHaveBeenCalledWith({
      where: { id: TENANT },
      data: { attendance_rules: { adult } },
    });
    expect(prisma.employee.updateMany).toHaveBeenCalledWith({
      where: { id: EMPLOYEE, tenant_id: TENANT },
      data: { youth_until: new Date('2027-05-01T00:00:00Z') },
    });
  });

  it('rejects a youth employee of another tenant', async () => {
    const { prisma, service } = setup();
    prisma.employee.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.updateRules({
        youthEmployees: [{ employeeId: EMPLOYEE, youthUntil: null }],
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('refuses non-admins', async () => {
    const { identity, service } = setup();
    identity.assertTenantAdminRole.mockImplementation(() => {
      throw new ForbiddenException();
    });
    await expect(service.getRules()).rejects.toThrow(ForbiddenException);
    await expect(service.updateRules({})).rejects.toThrow(ForbiddenException);
  });

  it('refuses hints to callers who are not report readers', async () => {
    const { identity, service } = setup();
    identity.assertAttendanceReportReader.mockImplementation(() => {
      throw new ForbiddenException();
    });
    await expect(service.getHints(range)).rejects.toThrow(ForbiddenException);
  });

  it('gives ACCOUNTING the break hints only (AUT-3018)', async () => {
    const admin = setup({ youthUntil: '2027-01-01' });
    const reader = setup({ youthUntil: '2027-01-01' });
    reader.identity.seesAttendanceDetails.mockReturnValue(false);
    const [full] = await admin.service.getHints(range);
    const [limited] = await reader.service.getHints(range);
    expect(full.weeks.length).toBeGreaterThan(0);
    expect(limited.weeks).toEqual([]);
    expect(limited.hints).toEqual(
      full.hints.filter((hint) => hint.kind === 'BREAK'),
    );
  });

  it('validates limits: whole positive minutes or null', async () => {
    const profile = countryDefaultRules('AT').adult;
    const errors = async (adult: object) =>
      validate(plainToInstance(UpdateAttendanceRulesDto, { adult }));
    expect(await errors(profile)).toEqual([]);
    expect(await errors({ ...profile, dailyMaxMinutes: -1 })).toHaveLength(1);
    expect(await errors({ ...profile, averageWeeks: 1.5 })).toHaveLength(1);
  });
});
