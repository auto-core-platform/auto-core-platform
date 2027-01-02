import { describe, expect, it, vi } from 'vitest';
import {
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  assertAuthorizedScheduleSite,
  assertCanReadSchedules,
  assertScheduleEmployee,
} from './hr-work-schedule.guards.js';
import { allSitesScope, otherSiteScope } from './hr-site-scope.spec.support.js';

describe('hr-work-schedule.guards', () => {
  describe('assertCanReadSchedules', () => {
    it.each(['OWNER', 'ADMIN', 'SALES'])(
      'allows %s to read schedules',
      (role) => {
        expect(() => assertCanReadSchedules(role)).not.toThrow();
      },
    );

    it.each([undefined, 'TECH'])(
      'rejects role %s from reading schedules',
      (role) => {
        expect(() => assertCanReadSchedules(role)).toThrow(ForbiddenException);
      },
    );
  });

  describe('assertScheduleEmployee', () => {
    it('rejects an employee that is not in the tenant', async () => {
      const prisma = {
        employee: { findFirst: vi.fn().mockResolvedValue(null) },
      };

      await expect(
        assertScheduleEmployee(
          prisma as never,
          allSitesScope(),
          'employee-9',
          'tenant-1',
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.employee.findFirst).toHaveBeenCalledWith({
        where: { id: 'employee-9', tenant_id: 'tenant-1' },
        select: { id: true },
      });
    });

    it('accepts an employee in the tenant', async () => {
      const prisma = {
        employee: {
          findFirst: vi.fn().mockResolvedValue({ id: 'employee-1' }),
        },
      };

      await expect(
        assertScheduleEmployee(
          prisma as never,
          allSitesScope(),
          'employee-1',
          'tenant-1',
        ),
      ).resolves.toBeUndefined();
    });

    it('rejects an employee of another site like an unknown one (AUT-4928)', async () => {
      const prisma = {
        employee: {
          findFirst: vi.fn().mockResolvedValue({ id: 'employee-1' }),
        },
      };

      await expect(
        assertScheduleEmployee(
          prisma as never,
          otherSiteScope(),
          'employee-1',
          'tenant-1',
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('assertAuthorizedScheduleSite', () => {
    const siteContext = {
      listAuthorizedSiteIds: vi.fn().mockResolvedValue(['site-1']),
    };

    it('rejects a site outside the caller authorized sites', async () => {
      await expect(
        assertAuthorizedScheduleSite(siteContext as never, 'site-2'),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('accepts an authorized site', async () => {
      await expect(
        assertAuthorizedScheduleSite(siteContext as never, 'site-1'),
      ).resolves.toBeUndefined();
    });
  });
});
