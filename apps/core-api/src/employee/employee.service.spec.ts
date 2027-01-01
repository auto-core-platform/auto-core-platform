import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { EmployeeRole, Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { formatLocalDate } from '../workshop/workshop-planner.time.js';
import { EmployeeService } from './employee.service.js';
import type { HrSiteScopeService } from '../hr/hr-site-scope.service.js';
import { allSitesScope } from '../hr/hr-site-scope.spec.support.js';

const mockPrisma = {
  employee: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    count: jest.fn(),
    findUnique: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    findFirstOrThrow: jest.fn(),
    deleteMany: jest.fn(),
  },
  employeeLeaveBalance: {
    findMany: jest.fn(),
    upsert: jest.fn(),
    count: jest.fn(),
  },
  inspectorEvidenceRevision: {
    count: jest.fn(),
  },
  leaveRequest: {
    groupBy: jest.fn(),
    count: jest.fn(),
  },
  employeeWorkSchedule: {
    findMany: jest.fn(),
  },
  employeeProductivity: {
    findMany: jest.fn().mockResolvedValue([]),
    create: jest.fn(),
    updateMany: jest.fn().mockResolvedValue({ count: 0 }),
  },
  attendanceCorrectionRequest: { count: jest.fn().mockResolvedValue(0) },
  attendanceEvent: {
    count: jest.fn(),
    findFirst: jest.fn(),
  },
  workshopTask: {
    count: jest.fn(),
  },
  workshopMedia: {
    count: jest.fn(),
  },
  workshopVoiceNoteDraft: {
    count: jest.fn(),
  },
  laborEntry: {
    count: jest.fn(),
  },
  site: {
    findFirst: jest.fn(),
    findMany: jest.fn().mockResolvedValue([]),
  },
  workshopOrder: {
    count: jest.fn(),
    findMany: jest.fn(),
    updateMany: jest.fn(),
  },
  tenantMember: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
  },
  loanerBooking: { count: jest.fn().mockResolvedValue(0) },
  tyreSetEvent: { count: jest.fn().mockResolvedValue(0) },
  $transaction: jest.fn(),
};

const mockScheduleService = {
  seedInitialSchedule: jest.fn(),
  defaultAnnualLeaveMinutes: jest.fn(),
};

describe('EmployeeService', () => {
  let service: EmployeeService;
  let siteScope: HrSiteScopeService;
  const mockTenantContext = {
    getAuthenticatedUser: jest.fn(),
    getTenantId: jest.fn(),
  };

  const baseEmployee = {
    id: 'emp-1',
    name: 'Jane Doe',
    role: EmployeeRole.MECHANIC,
    is_active: true,
    sort_order: 1,
    user_id: null,
    hired_on: new Date('2024-03-01T00:00:00.000Z'),
    annual_leave_minutes: 12875,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
  };

  afterEach(() => {
    jest.useRealTimers();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockTenantContext.getAuthenticatedUser.mockReturnValue({
      userId: 'user-1',
      email: 'admin@example.com',
      tenantId: 'tenant-1',
      role: 'ADMIN',
    });
    mockTenantContext.getTenantId.mockResolvedValue('tenant-1');
    mockPrisma.tenantMember.findFirst.mockResolvedValue({ id: 'member-1' });
    mockPrisma.tenantMember.findMany.mockResolvedValue([]);
    mockPrisma.$transaction.mockImplementation(
      async (callback: (transaction: typeof mockPrisma) => unknown) =>
        callback(mockPrisma),
    );
    mockPrisma.site.findFirst.mockResolvedValue({
      timezone: 'Europe/Vienna',
    });
    mockPrisma.employeeLeaveBalance.findMany.mockResolvedValue([]);
    mockPrisma.leaveRequest.groupBy.mockResolvedValue([]);
    mockPrisma.employeeWorkSchedule.findMany.mockResolvedValue([]);
    mockPrisma.employeeLeaveBalance.upsert.mockResolvedValue({
      id: 'balance-1',
      employee_id: 'emp-1',
      year: 2026,
      allowance_minutes: 12875,
      carryover_minutes: 0,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    });
    mockPrisma.employee.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.employee.deleteMany.mockResolvedValue({ count: 1 });
    mockPrisma.attendanceEvent.count.mockResolvedValue(0);
    mockPrisma.attendanceEvent.findFirst.mockResolvedValue(null);
    mockPrisma.workshopTask.count.mockResolvedValue(0);
    mockPrisma.workshopMedia.count.mockResolvedValue(0);
    mockPrisma.workshopVoiceNoteDraft.count.mockResolvedValue(0);
    mockPrisma.laborEntry.count.mockResolvedValue(0);
    mockPrisma.leaveRequest.count.mockResolvedValue(0);
    mockPrisma.employeeLeaveBalance.count.mockResolvedValue(0);
    mockPrisma.inspectorEvidenceRevision.count.mockResolvedValue(0);
    siteScope = allSitesScope();
    service = new EmployeeService(
      mockPrisma as unknown as PrismaService,
      mockTenantContext as unknown as TenantContextService,
      mockScheduleService as any,
      siteScope,
    );
  });

  describe('HR data of the own sites (AUT-4928)', () => {
    it('limits the list only on request', async () => {
      const visible = { in: ['emp-1'] };
      jest.mocked(siteScope.employeeFilter).mockResolvedValue(visible);
      mockPrisma.employee.findMany.mockResolvedValue([]);
      mockPrisma.employee.count.mockResolvedValue(0);

      await service.findAll({ ownSites: true });
      await service.findAll({});

      const [limited, all] = mockPrisma.employee.findMany.mock.calls.map(
        ([args]) => args.where,
      );
      expect(limited.id).toBe(visible);
      expect(mockPrisma.employee.count.mock.calls[0][0].where).toEqual(limited);
      expect(all).not.toHaveProperty('id');
    });

    it('checks the site for the leave allowance, not for the name', async () => {
      jest
        .mocked(siteScope.assertEmployee)
        .mockRejectedValue(new NotFoundException());
      mockPrisma.employee.findFirst.mockResolvedValue(baseEmployee);

      await expect(
        service.update('emp-1', { annualLeaveMinutes: 60 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(mockPrisma.employee.updateMany).not.toHaveBeenCalled();

      await service.update('emp-1', { name: 'Neu' });
      expect(mockPrisma.employee.updateMany).toHaveBeenCalledTimes(1);
    });
  });

  describe('colleague view (AUT-3057)', () => {
    const colleague = { ...baseEmployee, id: 'emp-2', user_id: 'pg-user-2' };
    const own = { ...baseEmployee, id: 'emp-1', user_id: 'pg-user-1' };
    const hidden = {
      userId: null,
      userEmail: null,
      userDisplayName: null,
      loginActive: null,
      homeSiteId: null,
      homeSiteName: null,
      motherLanguageCode: null,
      hiredOn: null,
      leaveServiceFrom: null,
      leaveEntitlementMonths: null,
      leaveRaiseMinutes: null,
      annualLeaveMinutes: null,
      carryoverMinutes: null,
      remainingLeaveMinutes: null,
      entitledLeaveMinutes: null,
      averageWorkdayMinutes: null,
    };

    const signInAs = (role: string) =>
      mockTenantContext.getAuthenticatedUser.mockReturnValue({
        userId: 'user-1',
        email: 'user@example.com',
        tenantId: 'tenant-1',
        role,
      });

    beforeEach(() => {
      mockPrisma.employee.findMany.mockResolvedValue([own, colleague]);
      mockPrisma.employee.count.mockResolvedValue(2);
      // The lookup of the caller's own employee record.
      mockPrisma.employee.findFirst.mockResolvedValue({ id: 'emp-1' });
      mockPrisma.employeeWorkSchedule.findMany.mockResolvedValue(
        ['emp-1', 'emp-2'].map((id) => ({
          employee_id: id,
          effective_from: new Date('2020-01-01T00:00:00.000Z'),
          site_id: 'site-graz',
          site: { name: 'Graz' },
          days: [],
        })),
      );
    });

    it('lists a colleague to SALES with only name, role and status', async () => {
      signInAs('SALES');

      const [mine, other] = (await service.findAll({})).data;

      expect(other).toMatchObject({
        id: 'emp-2',
        name: 'Jane Doe',
        role: EmployeeRole.MECHANIC,
        isActive: true,
        ...hidden,
      });
      expect(mine).toMatchObject({
        homeSiteName: 'Graz',
        userId: 'pg-user-1',
        hiredOn: '2024-03-01',
        annualLeaveMinutes: 12875,
      });
    });

    it('looks up the own record inside the tenant only', async () => {
      signInAs('SALES');

      await service.findAll({});

      expect(mockPrisma.employee.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: 'tenant-1' }),
        }),
      );
    });

    it('blanks the colleague on the detail read of SALES', async () => {
      signInAs('SALES');
      mockPrisma.employee.findFirst
        .mockResolvedValueOnce(colleague)
        .mockResolvedValueOnce(null);

      await expect(service.findOne('emp-2')).resolves.toMatchObject(hidden);
    });

    it.each(['OWNER', 'ADMIN', 'DEMO'])(
      'keeps every field for %s',
      async (role) => {
        signInAs(role);

        const [, other] = (await service.findAll({})).data;

        expect(other).toMatchObject({
          userId: 'pg-user-2',
          hiredOn: '2024-03-01',
          annualLeaveMinutes: 12875,
        });
      },
    );
  });

  it('lists active employees by default', async () => {
    mockPrisma.employee.findMany.mockResolvedValue([baseEmployee]);
    mockPrisma.employee.count.mockResolvedValue(1);

    const result = await service.findAll({});

    expect(mockPrisma.employee.findMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', is_active: true },
      orderBy: [{ sort_order: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      skip: 0,
      take: 25,
    });
    expect(result.meta).toEqual({
      total: 1,
      page: 1,
      limit: 25,
      totalPages: 1,
    });
  });

  it('supports role and includeInactive filters', async () => {
    mockPrisma.employee.findMany.mockResolvedValue([baseEmployee]);
    mockPrisma.employee.count.mockResolvedValue(1);

    await service.findAll({
      role: EmployeeRole.MECHANIC,
      includeInactive: true,
      page: 2,
      limit: 10,
    });

    expect(mockPrisma.employee.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-1', role: EmployeeRole.MECHANIC },
        skip: 10,
        take: 10,
      }),
    );
  });

  it('exposes userId (null) in mapped response when not linked', async () => {
    mockPrisma.employee.findMany.mockResolvedValue([baseEmployee]);
    mockPrisma.employee.count.mockResolvedValue(1);

    const result = await service.findAll({});

    expect(result.data[0].userId).toBeNull();
  });

  it('exposes userId in mapped response when linked', async () => {
    const linkedEmployee = { ...baseEmployee, user_id: 'user-uuid-abc' };
    mockPrisma.employee.findMany.mockResolvedValue([linkedEmployee]);
    mockPrisma.employee.count.mockResolvedValue(1);

    const result = await service.findAll({});

    expect(result.data[0].userId).toBe('user-uuid-abc');
  });

  it('exposes the linked account e-mail and name in the list', async () => {
    mockPrisma.employee.findMany.mockResolvedValue([
      { ...baseEmployee, user_id: 'user-uuid-abc' },
    ]);
    mockPrisma.employee.count.mockResolvedValue(1);
    mockPrisma.tenantMember.findMany.mockResolvedValue([
      {
        user_id: 'user-uuid-abc',
        user: {
          email: 'lukas@auto.core.at',
          firstName: 'Lukas',
          lastName: null,
        },
      },
    ]);

    const result = await service.findAll({});

    expect(result.data[0].userEmail).toBe('lukas@auto.core.at');
    expect(result.data[0].userDisplayName).toBe('Lukas');
  });

  it('maps hiredOn, annualLeaveMinutes, and remainingLeaveMinutes', async () => {
    // 2026 is the current year here.
    jest.useFakeTimers({ now: new Date('2026-12-06T10:00:00.000Z') });
    mockPrisma.employee.findMany.mockResolvedValue([baseEmployee]);
    mockPrisma.employee.count.mockResolvedValue(1);
    mockPrisma.employeeLeaveBalance.findMany.mockResolvedValue([
      {
        employee_id: 'emp-1',
        year: 2026,
        allowance_minutes: 12875,
        carryover_minutes: 1030,
      },
    ]);
    mockPrisma.leaveRequest.groupBy.mockResolvedValue([
      { employee_id: 'emp-1', _sum: { minutes_charged: 2850 } },
    ]);

    const result = await service.findAll({});

    expect(result.data[0].hiredOn).toBe('2024-03-01');
    expect(result.data[0].annualLeaveMinutes).toBe(12875);
    expect(result.data[0].carryoverMinutes).toBe(1030);
    expect(result.data[0].leaveBalanceYear).toBe(2026);
    expect(result.data[0].remainingLeaveMinutes).toBe(11055);
    expect(mockPrisma.employeeLeaveBalance.findMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        employee_id: { in: ['emp-1'] },
        year: 2026,
      },
      select: {
        employee_id: true,
        year: true,
        allowance_minutes: true,
        carryover_minutes: true,
      },
    });
    expect(mockPrisma.leaveRequest.groupBy).toHaveBeenCalledWith({
      by: ['employee_id'],
      where: {
        tenant_id: 'tenant-1',
        employee_id: { in: ['emp-1'] },
        status: { in: ['BOOKED', 'REQUESTED'] },
        leave_type: 'VACATION',
        start_on: {
          gte: new Date(Date.UTC(2026, 0, 1)),
          lt: new Date(Date.UTC(2027, 0, 1)),
        },
      },
      _sum: { minutes_charged: true },
    });
    expect(mockPrisma.site.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-1', is_active: true },
      }),
    );
  });

  it.each([
    ['AT', 30 * 480],
    ['DE', null],
  ])(
    'suggests the AUT-4241 raise after 25 years from the service date (%s)',
    async (country, expected) => {
      mockPrisma.site.findFirst.mockResolvedValue({
        timezone: 'Europe/Vienna',
        legal_entity: { country_iso: country },
      });
      mockPrisma.employee.findMany.mockResolvedValue([
        {
          ...baseEmployee,
          annual_leave_minutes: 25 * 480,
          leave_service_from: new Date('1990-01-01T00:00:00.000Z'),
        },
      ]);
      mockPrisma.employee.count.mockResolvedValue(1);
      mockPrisma.employeeWorkSchedule.findMany.mockResolvedValue([
        {
          employee_id: 'emp-1',
          effective_from: new Date('2020-01-01T00:00:00.000Z'),
          days: Array.from({ length: 5 }, () => ({
            is_working: true,
            start_time: '08:00',
            end_time: '16:00',
            break_minutes: 0,
          })),
        },
      ]);

      const result = await service.findAll({});

      expect(result.data[0].leaveServiceFrom).toBe('1990-01-01');
      expect(result.data[0].leaveCountry).toBe(country);
      expect(result.data[0].leaveRaiseMinutes).toBe(expected);
    },
  );

  it('lists the home site of the schedule in force today, read within the tenant', async () => {
    mockPrisma.employee.findMany.mockResolvedValue([baseEmployee]);
    mockPrisma.employee.count.mockResolvedValue(1);
    const version = (from: string, id: string, name: string) => ({
      employee_id: 'emp-1',
      effective_from: new Date(`${from}T00:00:00.000Z`),
      site_id: id,
      site: { name },
      days: [],
    });
    mockPrisma.employeeWorkSchedule.findMany.mockResolvedValue([
      version('2020-01-01', 'site-graz', 'Graz'),
      version('2999-01-01', 'site-wien', 'Wien'),
    ]);

    const result = await service.findAll({});

    expect(result.data[0]).toMatchObject({
      homeSiteId: 'site-graz',
      homeSiteName: 'Graz',
    });
    expect(mockPrisma.employeeWorkSchedule.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 'tenant-1' }),
      }),
    );
  });

  it('returns annual allowance when no current-year balance exists', async () => {
    // 2026 is the current year here.
    jest.useFakeTimers({ now: new Date('2026-12-06T10:00:00.000Z') });
    mockPrisma.employee.findMany.mockResolvedValue([baseEmployee]);
    mockPrisma.employee.count.mockResolvedValue(1);

    const result = await service.findAll({});

    expect(result.data[0].carryoverMinutes).toBe(0);
    expect(result.data[0].leaveBalanceYear).toBe(2026);
    expect(result.data[0].remainingLeaveMinutes).toBe(12875);
  });

  it('persists hire and leave fields when creating an employee', async () => {
    const createdEmployee = {
      ...baseEmployee,
      id: 'emp-new',
      hired_on: new Date('2026-02-03T00:00:00.000Z'),
      annual_leave_minutes: 0,
    };
    const updatedEmployee = {
      ...createdEmployee,
      annual_leave_minutes: 15450,
    };
    mockPrisma.employee.create.mockResolvedValue(createdEmployee);
    mockPrisma.employee.findFirstOrThrow.mockResolvedValue(updatedEmployee);
    mockScheduleService.seedInitialSchedule.mockResolvedValue({
      id: 'sched-1',
      days: [
        {
          weekday: 1,
          is_working: true,
          start_time: '07:30',
          end_time: '17:00',
          break_minutes: 0,
        },
      ],
    });
    mockScheduleService.defaultAnnualLeaveMinutes.mockReturnValue(12875);

    await service.create({
      name: 'New Mechanic',
      role: EmployeeRole.MECHANIC,
      hiredOn: '2026-02-03',
      annualLeaveMinutes: 15450,
    });

    expect(mockPrisma.$transaction).toHaveBeenCalled();
    expect(mockScheduleService.seedInitialSchedule).toHaveBeenCalledWith(
      mockPrisma,
      'tenant-1',
      'emp-new',
      new Date('2026-02-03T00:00:00.000Z'),
      undefined,
    );
    expect(mockPrisma.employee.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tenant_id: 'tenant-1',
          hired_on: new Date('2026-02-03T00:00:00.000Z'),
          annual_leave_minutes: 0,
        }),
      }),
    );
    expect(mockPrisma.employee.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'emp-new', tenant_id: 'tenant-1' },
        data: { annual_leave_minutes: 15450 },
      }),
    );
  });

  it('converts annualLeaveDays with the average workday of the newly created schedule, scoped to the tenant', async () => {
    const createdEmployee = {
      ...baseEmployee,
      id: 'emp-new',
      hired_on: new Date('2026-02-03T00:00:00.000Z'),
      annual_leave_minutes: 0,
    };
    mockPrisma.employee.create.mockResolvedValue(createdEmployee);
    mockPrisma.employee.findFirstOrThrow.mockResolvedValue({
      ...createdEmployee,
      annual_leave_minutes: 25 * 570,
    });
    mockScheduleService.seedInitialSchedule.mockResolvedValue({
      id: 'sched-1',
      days: [1, 2, 3, 4, 5].map((weekday) => ({
        weekday,
        is_working: true,
        start_time: '07:30',
        end_time: '17:00',
        break_minutes: 0,
      })),
    });

    await service.create({
      name: 'New Mechanic',
      role: EmployeeRole.MECHANIC,
      hiredOn: '2026-02-03',
      annualLeaveDays: 25,
    });

    expect(mockPrisma.employee.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'emp-new', tenant_id: 'tenant-1' },
        data: { annual_leave_minutes: 14250 },
      }),
    );
  });

  it.each([
    EmployeeRole.WORKSHOP_MANAGER,
    EmployeeRole.SALES,
    EmployeeRole.ACCOUNTING,
    EmployeeRole.APPRENTICE,
    EmployeeRole.DETAILER,
    EmployeeRole.OTHER,
  ])(
    'creates an office or support employee with the %s role (AUT-1405)',
    async (role) => {
      const createdEmployee = {
        ...baseEmployee,
        id: 'emp-new',
        role,
        hired_on: null,
        annual_leave_minutes: 0,
      };
      mockPrisma.employee.create.mockResolvedValue(createdEmployee);
      mockPrisma.employee.findFirstOrThrow.mockResolvedValue(createdEmployee);
      mockScheduleService.seedInitialSchedule.mockResolvedValue({
        id: 'sched-1',
        days: [],
      });

      await service.create({ name: 'Office Person', role });

      expect(mockPrisma.employee.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ tenant_id: 'tenant-1', role }),
      });
    },
  );

  it('seeds a schedule from the tenant-local current date when hire date is omitted', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-01-02T01:00:00.000Z'));
    try {
      mockPrisma.site.findFirst.mockResolvedValue({
        timezone: 'America/Los_Angeles',
      });
      const createdEmployee = {
        ...baseEmployee,
        id: 'emp-new',
        hired_on: null,
        annual_leave_minutes: 0,
      };
      mockPrisma.employee.create.mockResolvedValue(createdEmployee);
      mockPrisma.employee.findFirstOrThrow.mockResolvedValue({
        ...createdEmployee,
        annual_leave_minutes: 12875,
      });
      mockScheduleService.seedInitialSchedule.mockResolvedValue({
        id: 'sched-1',
        days: [],
      });
      mockScheduleService.defaultAnnualLeaveMinutes.mockReturnValue(12875);

      await service.create({
        name: 'Local Date Mechanic',
        role: EmployeeRole.MECHANIC,
      });

      expect(mockScheduleService.seedInitialSchedule).toHaveBeenCalledWith(
        mockPrisma,
        'tenant-1',
        'emp-new',
        new Date('2026-01-01T00:00:00.000Z'),
        undefined,
      );
      expect(
        mockScheduleService.defaultAnnualLeaveMinutes,
      ).toHaveBeenCalledWith(480);
    } finally {
      jest.useRealTimers();
    }
  });

  it('rejects SALES when updating hire or leave fields', async () => {
    mockTenantContext.getAuthenticatedUser.mockReturnValue({
      userId: 'sales-1',
      email: 'sales@example.com',
      tenantId: 'tenant-1',
      role: 'SALES',
    });
    mockPrisma.employee.findFirst.mockResolvedValue(baseEmployee);

    await expect(
      service.update('emp-1', { annualLeaveMinutes: 15450 }),
    ).rejects.toThrow('Tenant admin access is required.');
    await expect(
      service.update('emp-1', { hiredOn: '2026-05-01' }),
    ).rejects.toThrow('Tenant admin access is required.');
    await expect(
      service.update('emp-1', { leaveServiceFrom: '1999-05-01' }),
    ).rejects.toThrow('Tenant admin access is required.');
  });

  it('rejects SALES when creating an employee with hire or leave fields', async () => {
    mockTenantContext.getAuthenticatedUser.mockReturnValue({
      userId: 'sales-1',
      email: 'sales@example.com',
      tenantId: 'tenant-1',
      role: 'SALES',
    });

    for (const hrFields of [
      { annualLeaveMinutes: 15450 },
      { hiredOn: '2026-05-01' },
      { annualLeaveDays: 25 },
    ]) {
      await expect(
        service.create({
          name: 'New',
          role: EmployeeRole.PARTS_CLERK,
          ...hrFields,
        }),
      ).rejects.toThrow('Tenant admin access is required.');
    }
  });

  it('allows SALES to update roster fields without tenant admin access', async () => {
    mockTenantContext.getAuthenticatedUser.mockReturnValue({
      userId: 'sales-1',
      email: 'sales@example.com',
      tenantId: 'tenant-1',
      role: 'SALES',
    });
    mockPrisma.employee.findFirst.mockResolvedValue(baseEmployee);
    const updatedEmployee = {
      ...baseEmployee,
      name: 'Jane Updated',
      role: EmployeeRole.PARTS_CLERK,
      is_active: false,
      sort_order: 2,
      user_id: 'user-2',
      mother_language_code: 'de',
    };
    mockPrisma.employee.findFirst
      .mockResolvedValueOnce(baseEmployee)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(updatedEmployee);

    const result = await service.update('emp-1', {
      name: 'Jane Updated',
      role: EmployeeRole.PARTS_CLERK,
      isActive: false,
      sortOrder: 2,
      userId: 'user-2',
      motherLanguageCode: 'de',
    });

    expect(mockPrisma.employee.updateMany).toHaveBeenCalledWith({
      where: { id: 'emp-1', tenant_id: 'tenant-1' },
      data: {
        name: 'Jane Updated',
        role: EmployeeRole.PARTS_CLERK,
        is_active: false,
        sort_order: 2,
        user_id: 'user-2',
        mother_language_code: 'de',
        // Mechanic to parts clerk: the stored plannable setting is dropped.
        plannable: null,
      },
    });
    expect(result.name).toBe('Jane Updated');
    expect(result.role).toBe(EmployeeRole.PARTS_CLERK);
    expect(result.isActive).toBe(false);
  });

  it('updates an existing current-year balance with annual leave changes', async () => {
    const updatedEmployee = {
      ...baseEmployee,
      annual_leave_minutes: 15450,
    };
    mockPrisma.employee.findFirst
      .mockResolvedValueOnce(baseEmployee)
      .mockResolvedValueOnce(updatedEmployee);

    await service.update('emp-1', { annualLeaveMinutes: 15450 });

    const currentYear = Number(
      formatLocalDate(new Date(), 'Europe/Vienna').slice(0, 4),
    );
    expect(mockPrisma.employee.updateMany).toHaveBeenCalledWith({
      where: { id: 'emp-1', tenant_id: 'tenant-1' },
      data: { annual_leave_minutes: 15450 },
    });
    expect(mockPrisma.employeeLeaveBalance.upsert).toHaveBeenCalledWith({
      where: {
        tenant_id_employee_id_year: {
          tenant_id: 'tenant-1',
          employee_id: 'emp-1',
          year: currentYear,
        },
      },
      create: {
        tenant_id: 'tenant-1',
        employee_id: 'emp-1',
        year: currentYear,
        allowance_minutes: 15450,
        carryover_minutes: 0,
      },
      update: {
        allowance_minutes: {
          increment: 15450 - baseEmployee.annual_leave_minutes,
        },
      },
    });
  });

  it('creates a missing current-year balance with zero carryover', async () => {
    const updatedEmployee = {
      ...baseEmployee,
      annual_leave_minutes: 15450,
    };
    mockPrisma.employee.findFirst
      .mockResolvedValueOnce(baseEmployee)
      .mockResolvedValueOnce(updatedEmployee);

    const currentYear = Number(
      formatLocalDate(new Date(), 'Europe/Vienna').slice(0, 4),
    );

    await service.update('emp-1', { annualLeaveMinutes: 15450 });

    expect(mockPrisma.employeeLeaveBalance.upsert).toHaveBeenCalledWith({
      where: {
        tenant_id_employee_id_year: {
          tenant_id: 'tenant-1',
          employee_id: 'emp-1',
          year: currentYear,
        },
      },
      create: {
        tenant_id: 'tenant-1',
        employee_id: 'emp-1',
        year: currentYear,
        allowance_minutes: 15450,
        carryover_minutes: 0,
      },
      update: {
        allowance_minutes: {
          increment: 15450 - baseEmployee.annual_leave_minutes,
        },
      },
    });
  });

  it('lists open orders of an employee scoped to the tenant', async () => {
    mockPrisma.employee.findFirst.mockResolvedValue(baseEmployee);
    mockPrisma.site.findMany.mockResolvedValueOnce([{ id: 'site-1' }]);
    mockPrisma.workshopOrder.findMany.mockResolvedValue([
      { id: 'o1', order_number: 'A-1', status: 'IN_PROGRESS' },
      { id: 'o2', order_number: 'A-2', status: 'INTAKE' },
    ]);

    const result = await service.findOpenOrders('emp-1');

    expect(mockPrisma.workshopOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          OR: [{ site_id: { in: ['site-1'] } }, { site_id: null }],
          mechanic_id: 'emp-1',
          status: { in: ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'] },
        },
      }),
    );
    expect(result).toEqual({
      count: 2,
      orders: [
        { id: 'o1', orderNumber: 'A-1', status: 'IN_PROGRESS' },
        { id: 'o2', orderNumber: 'A-2', status: 'INTAKE' },
      ],
      sites: [],
    });
  });

  it('throws not found when listing open orders of a foreign employee', async () => {
    mockPrisma.employee.findFirst.mockResolvedValue(null);

    await expect(service.findOpenOrders('other')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('hands open orders to another active employee when deactivating', async () => {
    mockPrisma.employee.findFirst
      .mockResolvedValueOnce(baseEmployee)
      .mockResolvedValueOnce({ id: 'emp-2' })
      .mockResolvedValueOnce({ ...baseEmployee, is_active: false });
    mockPrisma.site.findMany.mockResolvedValueOnce([{ id: 'site-1' }]);
    mockPrisma.workshopOrder.findMany.mockResolvedValue([
      { id: 'o1' },
      { id: 'o2' },
    ]);
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 2 });

    const result = await service.update('emp-1', {
      isActive: false,
      reassignOpenOrdersTo: 'emp-2',
    });

    expect(result.reassignedOrderIds).toEqual(['o1', 'o2']);

    expect(mockPrisma.employee.findFirst).toHaveBeenNthCalledWith(2, {
      where: {
        id: 'emp-2',
        tenant_id: 'tenant-1',
        is_active: true,
        OR: [
          { plannable: true },
          { plannable: null, role: EmployeeRole.MECHANIC },
        ],
      },
      select: { id: true },
    });
    expect(mockPrisma.workshopOrder.updateMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        OR: [{ site_id: { in: ['site-1'] } }, { site_id: null }],
        mechanic_id: 'emp-1',
        status: { in: ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'] },
      },
      data: { mechanic_id: 'emp-2' },
    });
  });

  it('gives handed-over orders back on undo, only those still with the new mechanic', async () => {
    mockPrisma.employee.findFirst
      .mockResolvedValueOnce({ ...baseEmployee, is_active: false })
      .mockResolvedValueOnce(baseEmployee);
    mockPrisma.site.findMany.mockResolvedValueOnce([{ id: 'site-1' }]);
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 2 });

    const result = await service.update('emp-1', {
      isActive: true,
      restoreOrderIds: ['o1', 'o2', 'o3'],
      restoreFromMechanicId: 'emp-2',
    });

    expect(mockPrisma.workshopOrder.updateMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['o1', 'o2', 'o3'] },
        tenant_id: 'tenant-1',
        OR: [{ site_id: { in: ['site-1'] } }, { site_id: null }],
        mechanic_id: 'emp-2',
        status: { in: ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'] },
      },
      data: { mechanic_id: 'emp-1' },
    });
    expect(result.restoredOrderCount).toBe(2);
  });

  it('restores orders that were left unassigned when the assignment was cleared', async () => {
    mockPrisma.employee.findFirst
      .mockResolvedValueOnce({ ...baseEmployee, is_active: false })
      .mockResolvedValueOnce(baseEmployee);
    mockPrisma.site.findMany.mockResolvedValueOnce([]);
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });

    await service.update('emp-1', {
      isActive: true,
      restoreOrderIds: ['o1'],
      restoreFromMechanicId: null,
    });

    expect(mockPrisma.workshopOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ mechanic_id: null }),
      }),
    );
  });

  it.each([
    [
      'without isActive=true',
      baseEmployee,
      { restoreOrderIds: ['o1'], restoreFromMechanicId: 'emp-2' },
    ],
    [
      'on an already active employee',
      baseEmployee,
      {
        isActive: true,
        restoreOrderIds: ['o1'],
        restoreFromMechanicId: 'emp-2',
      },
    ],
    [
      'on a non-mechanic',
      { ...baseEmployee, is_active: false, role: EmployeeRole.SALES },
      {
        isActive: true,
        restoreOrderIds: ['o1'],
        restoreFromMechanicId: 'emp-2',
      },
    ],
    [
      'without restoreFromMechanicId',
      { ...baseEmployee, is_active: false },
      { isActive: true, restoreOrderIds: ['o1'] },
    ],
  ])('rejects restoring orders %s', async (_label, employee, dto) => {
    mockPrisma.employee.findFirst.mockResolvedValue(employee);

    await expect(service.update('emp-1', dto)).rejects.toThrow(
      BadRequestException,
    );
    expect(mockPrisma.workshopOrder.updateMany).not.toHaveBeenCalled();
  });

  it('clears the mechanic of open orders when reassignOpenOrdersTo is null', async () => {
    mockPrisma.employee.findFirst
      .mockResolvedValueOnce(baseEmployee)
      .mockResolvedValueOnce({ ...baseEmployee, is_active: false });
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 4 });

    await service.update('emp-1', {
      isActive: false,
      reassignOpenOrdersTo: null,
    });

    expect(mockPrisma.workshopOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { mechanic_id: null } }),
    );
  });

  it.each([
    ['without isActive=false', { reassignOpenOrdersTo: 'emp-2' }],
    [
      'to the same employee',
      { isActive: false, reassignOpenOrdersTo: 'emp-1' },
    ],
  ])('rejects reassigning open orders %s', async (_label, dto) => {
    mockPrisma.employee.findFirst.mockResolvedValue(baseEmployee);

    await expect(service.update('emp-1', dto)).rejects.toThrow(
      BadRequestException,
    );
    expect(mockPrisma.workshopOrder.updateMany).not.toHaveBeenCalled();
  });

  it('rejects an inactive or foreign reassignment target', async () => {
    mockPrisma.employee.findFirst
      .mockResolvedValueOnce(baseEmployee)
      .mockResolvedValueOnce(null);

    await expect(
      service.update('emp-1', {
        isActive: false,
        reassignOpenOrdersTo: 'emp-9',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(mockPrisma.employee.findFirst).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'emp-9',
          OR: [
            { plannable: true },
            { plannable: null, role: EmployeeRole.MECHANIC },
          ],
        }),
      }),
    );
    expect(mockPrisma.workshopOrder.updateMany).not.toHaveBeenCalled();
  });

  it('rejects a service advisor as reassignment target with 400', async () => {
    // The role filter in the lookup excludes non-mechanics, so no row comes back.
    mockPrisma.employee.findFirst
      .mockResolvedValueOnce(baseEmployee)
      .mockResolvedValueOnce(null);

    await expect(
      service.update('emp-1', {
        isActive: false,
        reassignOpenOrdersTo: 'advisor-1',
      }),
    ).rejects.toThrow('another active plannable employee');
    expect(mockPrisma.workshopOrder.updateMany).not.toHaveBeenCalled();
  });

  it('throws not found on update missing employee', async () => {
    mockPrisma.employee.findFirst.mockResolvedValue(null);

    await expect(service.update('missing', { name: 'New' })).rejects.toThrow(
      NotFoundException,
    );
  });

  it('links a userId when provided in update', async () => {
    const linkedEmployee = { ...baseEmployee, user_id: 'user-uuid-xyz' };
    mockPrisma.employee.findFirst
      .mockResolvedValueOnce(baseEmployee)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(linkedEmployee);

    const result = await service.update('emp-1', { userId: 'user-uuid-xyz' });

    expect(mockPrisma.tenantMember.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          user_id: 'user-uuid-xyz',
          is_active: true,
        },
      }),
    );

    expect(mockPrisma.employee.updateMany).toHaveBeenCalledWith({
      where: { id: 'emp-1', tenant_id: 'tenant-1' },
      data: { user_id: 'user-uuid-xyz' },
    });
    expect(result.userId).toBe('user-uuid-xyz');
  });

  it('unlinks a userId when null is provided in update', async () => {
    const linkedEmployee = { ...baseEmployee, user_id: 'user-uuid-xyz' };
    const updatedEmployee = {
      ...baseEmployee,
      user_id: null,
    };
    mockPrisma.employee.findFirst
      .mockResolvedValueOnce(linkedEmployee)
      .mockResolvedValueOnce(updatedEmployee);

    const result = await service.update('emp-1', { userId: null });

    expect(mockPrisma.employee.updateMany).toHaveBeenCalledWith({
      where: { id: 'emp-1', tenant_id: 'tenant-1' },
      data: { user_id: null },
    });
    expect(result.userId).toBeNull();
  });

  it('maps a P2002 race on update to ConflictException', async () => {
    mockPrisma.employee.findFirst
      .mockResolvedValueOnce(baseEmployee)
      .mockResolvedValueOnce(null);
    const p2002 = Object.assign(
      new Prisma.PrismaClientKnownRequestError('Unique constraint violation', {
        code: 'P2002',
        clientVersion: '0',
      }),
    );
    mockPrisma.employee.updateMany.mockRejectedValue(p2002);

    await expect(
      service.update('emp-1', { userId: 'user-uuid-taken' }),
    ).rejects.toThrow(ConflictException);
  });

  it('rejects linking a user who is not an active member of the tenant', async () => {
    mockPrisma.employee.findFirst.mockResolvedValue(baseEmployee);
    mockPrisma.tenantMember.findFirst.mockResolvedValue(null);

    await expect(
      service.update('emp-1', { userId: 'foreign-user' }),
    ).rejects.toThrow(UnprocessableEntityException);
    await expect(
      service.create({
        name: 'X',
        role: EmployeeRole.MECHANIC,
        userId: 'foreign-user',
      }),
    ).rejects.toMatchObject({
      response: { code: 'EMPLOYEE_USER_NOT_TENANT_MEMBER' },
    });
    expect(mockPrisma.employee.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.employee.create).not.toHaveBeenCalled();
  });

  it('rejects a user already linked to another employee with a domain code', async () => {
    mockPrisma.employee.findFirst
      .mockResolvedValueOnce(baseEmployee)
      .mockResolvedValueOnce({ id: 'emp-other' });

    await expect(
      service.update('emp-1', { userId: 'user-uuid-taken' }),
    ).rejects.toMatchObject({
      response: { code: 'EMPLOYEE_USER_ALREADY_LINKED' },
    });
    expect(mockPrisma.employee.updateMany).not.toHaveBeenCalled();
  });

  it('sets userId when provided in create', async () => {
    mockPrisma.employee.findFirst.mockReset();
    mockPrisma.employee.findFirst.mockResolvedValue(null);
    const newEmployee = {
      ...baseEmployee,
      id: 'emp-new',
      user_id: 'user-uuid-new',
      annual_leave_minutes: 12875,
    };
    mockPrisma.employee.create.mockResolvedValue({
      ...newEmployee,
      annual_leave_minutes: 0,
    });
    mockPrisma.employee.findFirstOrThrow.mockResolvedValue(newEmployee);
    mockScheduleService.seedInitialSchedule.mockResolvedValue({
      id: 'sched-1',
      days: [
        {
          weekday: 1,
          is_working: true,
          start_time: '07:30',
          end_time: '17:00',
          break_minutes: 0,
        },
      ],
    });
    mockScheduleService.defaultAnnualLeaveMinutes.mockReturnValue(12875);

    const result = await service.create({
      name: 'New Mechanic',
      role: EmployeeRole.MECHANIC,
      userId: 'user-uuid-new',
    });

    expect(mockPrisma.employee.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ user_id: 'user-uuid-new' }),
      }),
    );
    expect(result.userId).toBe('user-uuid-new');
  });

  it('throws ConflictException when creating with a userId already in use', async () => {
    const p2002 = Object.assign(
      new Prisma.PrismaClientKnownRequestError('Unique constraint violation', {
        code: 'P2002',
        clientVersion: '0',
      }),
    );
    mockPrisma.employee.create.mockRejectedValue(p2002);

    await expect(
      service.create({
        name: 'Duplicate',
        role: EmployeeRole.MECHANIC,
        userId: 'user-uuid-taken',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('soft-disables employee on first delete when unreferenced', async () => {
    mockPrisma.employee.findFirst.mockResolvedValue(baseEmployee);
    mockPrisma.workshopOrder.count.mockResolvedValue(0);

    const result = await service.remove('emp-1');

    expect(result.isActive).toBe(false);
    expect(mockPrisma.employee.updateMany).toHaveBeenCalledWith({
      where: { id: 'emp-1', tenant_id: 'tenant-1' },
      data: { is_active: false },
    });
  });

  it('blocks delete when employee is referenced by workshop orders', async () => {
    mockPrisma.employee.findFirst.mockResolvedValue(baseEmployee);
    mockPrisma.workshopOrder.count.mockResolvedValue(1);

    await expect(service.remove('emp-1')).rejects.toThrow(ConflictException);
    expect(mockPrisma.employee.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.employee.deleteMany).not.toHaveBeenCalled();
    expect(mockPrisma.workshopOrder.count).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        mechanic_id: 'emp-1',
      },
    });
  });

  it('hard deletes only when already inactive and unreferenced', async () => {
    mockPrisma.employee.findFirst.mockResolvedValue({
      ...baseEmployee,
      is_active: false,
    });
    mockPrisma.workshopOrder.count.mockResolvedValue(0);

    const result = await service.remove('emp-1');

    expect(result).toEqual({ id: 'emp-1', deleted: true });
    expect(mockPrisma.employee.deleteMany).toHaveBeenCalledWith({
      where: { id: 'emp-1', tenant_id: 'tenant-1' },
    });
    expect(mockPrisma.workshopTask.count).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', mechanic_id: 'emp-1' },
    });
    expect(mockPrisma.workshopMedia.count).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', uploaded_by_employee_id: 'emp-1' },
    });
    expect(mockPrisma.workshopVoiceNoteDraft.count).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', mechanic_employee_id: 'emp-1' },
    });
    expect(mockPrisma.laborEntry.count).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', employee_id: 'emp-1' },
    });
    expect(mockPrisma.attendanceEvent.count).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', employee_id: 'emp-1' },
    });
    expect(mockPrisma.leaveRequest.count).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', employee_id: 'emp-1' },
    });
    expect(mockPrisma.employeeLeaveBalance.count).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', employee_id: 'emp-1' },
    });
  });

  it('soft-disables active employees even when HR rows exist', async () => {
    mockPrisma.employee.findFirst.mockResolvedValue(baseEmployee);
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.attendanceEvent.count.mockResolvedValue(1);

    const result = await service.remove('emp-1');

    expect(result.isActive).toBe(false);
    expect(mockPrisma.employee.updateMany).toHaveBeenCalled();
    expect(mockPrisma.employee.deleteMany).not.toHaveBeenCalled();
  });

  it('soft-disables active employees even when linked work records exist', async () => {
    mockPrisma.employee.findFirst.mockResolvedValue(baseEmployee);
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.workshopTask.count.mockResolvedValue(1);
    mockPrisma.workshopMedia.count.mockResolvedValue(1);
    mockPrisma.workshopVoiceNoteDraft.count.mockResolvedValue(1);

    const result = await service.remove('emp-1');

    expect(result.isActive).toBe(false);
    expect(mockPrisma.employee.updateMany).toHaveBeenCalledWith({
      where: { id: 'emp-1', tenant_id: 'tenant-1' },
      data: { is_active: false },
    });
    expect(mockPrisma.employee.deleteMany).not.toHaveBeenCalled();
  });

  it('blocks hard delete when an HR row references the employee', async () => {
    mockPrisma.employee.findFirst.mockResolvedValue({
      ...baseEmployee,
      is_active: false,
    });
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.employeeLeaveBalance.count.mockResolvedValue(1);

    await expect(service.remove('emp-1')).rejects.toThrow(ConflictException);
    expect(mockPrisma.employee.deleteMany).not.toHaveBeenCalled();
  });

  it('blocks hard delete when a restrictive work record references the employee', async () => {
    mockPrisma.employee.findFirst.mockResolvedValue({
      ...baseEmployee,
      is_active: false,
    });
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.laborEntry.count.mockResolvedValue(1);

    await expect(service.remove('emp-1')).rejects.toThrow(ConflictException);
    expect(mockPrisma.employee.deleteMany).not.toHaveBeenCalled();
  });

  describe('login lock/unlock (AUT-3043)', () => {
    const mockTenantMemberService = {
      setActiveByUserId: jest.fn(),
    };

    beforeEach(() => {
      mockTenantMemberService.setActiveByUserId.mockReset();
      service = new EmployeeService(
        mockPrisma as unknown as PrismaService,
        mockTenantContext as unknown as TenantContextService,
        mockScheduleService as never,
        siteScope,
        undefined,
        undefined,
        mockTenantMemberService as never,
      );
    });

    it('locks the linked tenant member login when deactivating with lockLogin=true', async () => {
      const linked = { ...baseEmployee, user_id: 'user-sales-1' };
      const postCommit = jest.fn();
      mockTenantMemberService.setActiveByUserId.mockResolvedValue(postCommit);
      mockPrisma.employee.findFirst
        .mockResolvedValueOnce(linked)
        .mockResolvedValueOnce({ ...linked, is_active: false });
      mockPrisma.employee.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.tenantMember.findMany.mockResolvedValue([
        {
          user_id: 'user-sales-1',
          is_active: false,
          user: {
            email: 'sales@example.com',
            firstName: 'Sam',
            lastName: 'Sales',
          },
        },
      ]);

      const result = await service.update('emp-1', {
        isActive: false,
        lockLogin: true,
      });

      expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
      expect(mockTenantMemberService.setActiveByUserId).toHaveBeenCalledWith(
        'tenant-1',
        'user-sales-1',
        false,
        mockPrisma,
      );
      expect(postCommit).toHaveBeenCalledTimes(1);
      expect(result.isActive).toBe(false);
      expect(result.loginActive).toBe(false);
    });

    it('unlocks the linked tenant member login when activating with unlockLogin=true', async () => {
      const linkedInactive = {
        ...baseEmployee,
        is_active: false,
        user_id: 'user-sales-1',
      };
      const postCommit = jest.fn();
      mockTenantMemberService.setActiveByUserId.mockResolvedValue(postCommit);
      mockPrisma.employee.findFirst
        .mockResolvedValueOnce(linkedInactive)
        .mockResolvedValueOnce({ ...linkedInactive, is_active: true });
      mockPrisma.employee.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.tenantMember.findMany.mockResolvedValue([
        {
          user_id: 'user-sales-1',
          is_active: true,
          user: {
            email: 'sales@example.com',
            firstName: 'Sam',
            lastName: 'Sales',
          },
        },
      ]);

      const result = await service.update('emp-1', {
        isActive: true,
        unlockLogin: true,
      });

      expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
      expect(mockTenantMemberService.setActiveByUserId).toHaveBeenCalledWith(
        'tenant-1',
        'user-sales-1',
        true,
        mockPrisma,
      );
      expect(postCommit).toHaveBeenCalledTimes(1);
      expect(result.isActive).toBe(true);
      expect(result.loginActive).toBe(true);
    });

    it('rejects lockLogin without isActive=false and unlockLogin without isActive=true', async () => {
      mockPrisma.employee.findFirst.mockResolvedValue({
        ...baseEmployee,
        user_id: 'user-sales-1',
      });

      await expect(
        service.update('emp-1', { lockLogin: true }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.update('emp-1', { unlockLogin: true }),
      ).rejects.toThrow(BadRequestException);
      expect(mockTenantMemberService.setActiveByUserId).not.toHaveBeenCalled();
    });

    it('does not deactivate employee when setActiveByUserId throws', async () => {
      mockPrisma.employee.findFirst.mockResolvedValue({
        ...baseEmployee,
        user_id: 'user-owner-1',
      });
      mockTenantMemberService.setActiveByUserId.mockRejectedValue(
        new ConflictException('Last admin'),
      );

      await expect(
        service.update('emp-1', { isActive: false, lockLogin: true }),
      ).rejects.toThrow(ConflictException);
      expect(mockPrisma.employee.updateMany).not.toHaveBeenCalled();
    });

    it('does not run post-commit login sync when saveEmployeeUpdate throws', async () => {
      const linked = {
        ...baseEmployee,
        is_active: false,
        user_id: 'user-sales-1',
      };
      const postCommit = jest.fn();
      mockPrisma.employee.findFirst.mockResolvedValueOnce(linked);
      mockTenantMemberService.setActiveByUserId.mockResolvedValue(postCommit);
      mockPrisma.employee.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.update('emp-1', { isActive: true, unlockLogin: true }),
      ).rejects.toThrow(NotFoundException);

      expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
      expect(mockTenantMemberService.setActiveByUserId).toHaveBeenCalledWith(
        'tenant-1',
        'user-sales-1',
        true,
        mockPrisma,
      );
      expect(postCommit).not.toHaveBeenCalled();
    });
  });

  describe('role change away from MECHANIC (AUT-3050)', () => {
    const toSales = { role: EmployeeRole.SALES };

    beforeEach(() => {
      mockPrisma.employee.findFirst.mockResolvedValue(baseEmployee);
      mockPrisma.workshopOrder.count.mockResolvedValue(0);
      mockPrisma.laborEntry.count.mockResolvedValue(0);
      mockPrisma.employeeProductivity.findMany.mockResolvedValue([]);
      mockPrisma.site.findMany.mockResolvedValue([{ id: 'site-1' }]);
      mockPrisma.workshopOrder.findMany.mockResolvedValue([{ id: 'o1' }]);
      mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });
    });

    it('AUT-3066: switching plannable off with open orders needs a decision', async () => {
      mockPrisma.workshopOrder.count.mockResolvedValue(2);

      await expect(
        service.update('emp-1', { plannable: false }),
      ).rejects.toMatchObject({
        response: { code: 'EMPLOYEE_OPEN_ORDERS_DECISION_REQUIRED' },
      });
      expect(mockPrisma.employee.updateMany).not.toHaveBeenCalled();
    });

    it('AUT-3066: switching plannable off with running labor time is refused', async () => {
      mockPrisma.laborEntry.count.mockResolvedValue(1);

      await expect(
        service.update('emp-1', {
          plannable: false,
          reassignOpenOrdersTo: null,
        }),
      ).rejects.toMatchObject({
        response: { code: 'EMPLOYEE_LABOR_RUNNING' },
      });
      expect(mockPrisma.employee.updateMany).not.toHaveBeenCalled();
    });

    it('AUT-3066: a mechanic who becomes a plannable apprentice needs no handover', async () => {
      mockPrisma.workshopOrder.count.mockResolvedValue(4);
      mockPrisma.employee.updateMany.mockResolvedValue({ count: 1 });

      await service.update('emp-1', {
        role: EmployeeRole.APPRENTICE,
        plannable: true,
      });

      expect(mockPrisma.workshopOrder.count).not.toHaveBeenCalled();
      expect(mockPrisma.employee.updateMany).toHaveBeenCalled();
    });

    it('refuses while labor time is running, even with a handover decision', async () => {
      mockPrisma.laborEntry.count.mockResolvedValue(1);

      await expect(
        service.update('emp-1', { ...toSales, reassignOpenOrdersTo: null }),
      ).rejects.toMatchObject({
        response: { code: 'EMPLOYEE_LABOR_RUNNING' },
      });

      expect(mockPrisma.laborEntry.count).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-1', employee_id: 'emp-1', ended_at: null },
      });
      expect(mockPrisma.employee.updateMany).not.toHaveBeenCalled();
    });

    it('requires a decision while open orders exist', async () => {
      mockPrisma.workshopOrder.count.mockResolvedValue(4);

      await expect(service.update('emp-1', toSales)).rejects.toMatchObject({
        response: {
          code: 'EMPLOYEE_OPEN_ORDERS_DECISION_REQUIRED',
          count: '4',
        },
      });

      expect(mockPrisma.workshopOrder.count).toHaveBeenCalledWith({
        where: {
          tenant_id: 'tenant-1',
          mechanic_id: 'emp-1',
          status: { in: ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'] },
        },
      });
      expect(mockPrisma.employee.updateMany).not.toHaveBeenCalled();
    });

    it('clears the assignment of open orders together with the role change', async () => {
      mockPrisma.workshopOrder.count.mockResolvedValue(1);

      const result = await service.update('emp-1', {
        ...toSales,
        reassignOpenOrdersTo: null,
      });

      expect(result.reassignedOrderIds).toEqual(['o1']);
      expect(mockPrisma.workshopOrder.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            mechanic_id: 'emp-1',
          }),
          data: { mechanic_id: null },
        }),
      );
    });

    it('accepts one decision per site as the handover decision', async () => {
      mockPrisma.workshopOrder.count.mockResolvedValue(1);
      mockPrisma.workshopOrder.findMany.mockResolvedValue([
        { id: 'o1', site_id: 'site-1' },
      ]);

      const result = await service.update('emp-1', {
        ...toSales,
        reassignOpenOrdersBySite: [{ siteId: 'site-1', mechanicId: null }],
      });

      expect(result.reassignedOrderIds).toEqual(['o1']);
    });

    it('changes the role without a decision when there are no open orders', async () => {
      await service.update('emp-1', toSales);

      expect(mockPrisma.employee.updateMany).toHaveBeenCalled();
      expect(mockPrisma.workshopOrder.updateMany).not.toHaveBeenCalled();
    });
  });
});
