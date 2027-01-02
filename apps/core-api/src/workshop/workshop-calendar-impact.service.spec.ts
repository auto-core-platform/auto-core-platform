import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ForbiddenException, BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { WorkshopCalendarImpactService } from './workshop-calendar-impact.service.js';
import { WorkshopSettingsService } from './workshop-settings.service.js';
import {
  mockPrisma,
  mockTenantContext,
  resetWorkshopMocks,
  workshopPrismaProvider,
  workshopSiteProvider,
  workshopTenantProvider,
} from './workshop.spec.support.js';

const TENANT_ID = '00000000-0000-0000-0000-000000000001';

const openings = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  is_closed: weekday === 7,
  open_time: weekday === 6 ? '08:00' : '07:30',
  close_time: weekday === 6 ? '12:00' : '17:00',
}));

const dtoOpenings = openings.map((row) => ({
  weekday: row.weekday,
  isClosed: row.is_closed,
  openTime: row.open_time,
  closeTime: row.close_time,
}));

// Fixed far-future Monday (2037-12-07) and Saturday (2037-12-12), Vienna = UTC+1.
const MONDAY_ORDER = {
  id: 'o-1',
  order_number: 'WO-1',
  scheduled_start_at: new Date('2037-12-07T08:00:00.000Z'),
  scheduled_end_at: new Date('2037-12-07T09:30:00.000Z'),
  customer: { first_name: 'Anna', last_name: 'Muster', company_name: null },
};
const SATURDAY_ORDER = {
  id: 'o-2',
  order_number: 'WO-2',
  scheduled_start_at: new Date('2037-12-12T09:00:00.000Z'),
  scheduled_end_at: new Date('2037-12-12T10:30:00.000Z'),
  customer: { first_name: 'A', last_name: 'B', company_name: 'Muster GmbH' },
};

describe('WorkshopCalendarImpactService', () => {
  let service: WorkshopCalendarImpactService;
  const settingsService = { getSettingsForSite: vi.fn() };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WorkshopCalendarImpactService,
        workshopPrismaProvider,
        workshopTenantProvider,
        workshopSiteProvider,
        { provide: WorkshopSettingsService, useValue: settingsService },
      ],
    }).compile();
    service = module.get(WorkshopCalendarImpactService);
    resetWorkshopMocks();
    mockTenantContext.getTenantId.mockResolvedValue(TENANT_ID);
    mockTenantContext.getAuthenticatedUser.mockReturnValue({
      userId: 'u-1',
      email: 'a@example.com',
      tenantId: TENANT_ID,
      role: 'ADMIN',
    });
    settingsService.getSettingsForSite.mockResolvedValue({
      timezone: 'Europe/Vienna',
      openingHours: openings,
    });
    mockPrisma.workshopHoliday.findMany.mockResolvedValue([]);
    mockPrisma.workshopOrder.findMany.mockResolvedValue([
      MONDAY_ORDER,
      SATURDAY_ORDER,
    ]);
  });

  it('lists the appointment that a new closed holiday hits, scoped to tenant and site', async () => {
    const result = await service.check({
      holiday: { observedOn: '2037-12-07', isClosed: true },
    });

    expect(result.total).toBe(1);
    expect(result.conflicts[0]).toMatchObject({
      orderId: 'o-1',
      orderNumber: 'WO-1',
      customerName: 'Anna Muster',
      reason: 'CLOSED',
    });
    expect(mockPrisma.workshopOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: TENANT_ID,
          site_id: 'site-1',
          status: 'SCHEDULED',
        }),
      }),
    );
    expect(mockPrisma.workshopHoliday.findMany).toHaveBeenCalledWith({
      where: { tenant_id: TENANT_ID, site_id: 'site-1' },
    });
  });

  it('lists the Saturday appointment when Saturday becomes closed', async () => {
    const result = await service.check({
      openingHours: dtoOpenings.map((row) =>
        row.weekday === 6 ? { ...row, isClosed: true } : row,
      ),
    });

    expect(result.conflicts.map((row) => row.orderNumber)).toEqual(['WO-2']);
    expect(result.conflicts[0].customerName).toBe('Muster GmbH');
  });

  it('reports OUTSIDE_HOURS for a shortened open window', async () => {
    const result = await service.check({
      holiday: {
        observedOn: '2037-12-07',
        isClosed: false,
        openTime: '07:30',
        closeTime: '08:30',
      },
    });

    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0].reason).toBe('OUTSIDE_HOURS');
  });

  it('returns no conflicts when nothing is affected (empty state)', async () => {
    const result = await service.check({
      holiday: { observedOn: '2037-12-08', isClosed: true },
    });

    expect(result).toEqual({ total: 0, conflicts: [] });
  });

  it('keeps an unrelated holiday in place when another holiday is checked', async () => {
    mockPrisma.workshopHoliday.findMany.mockResolvedValue([
      {
        id: 'h-1',
        name: 'Closed',
        observed_on: new Date('2037-12-07T00:00:00.000Z'),
        repeats_annually: false,
        is_closed: true,
        open_time: null,
        close_time: null,
      },
    ]);
    const result = await service.check({
      holiday: {
        holidayId: '11111111-1111-4111-8111-111111111111',
        observedOn: '2037-12-08',
      },
    });
    // Different id: the stored holiday stays, so Monday was already closed (no new conflict).
    expect(result.total).toBe(0);
  });

  it('replaces the edited holiday and reports the appointment it newly hits', async () => {
    const holidayId = '11111111-1111-4111-8111-111111111111';
    mockPrisma.workshopHoliday.findMany.mockResolvedValue([
      {
        id: holidayId,
        name: 'Short day',
        observed_on: new Date('2037-12-07T00:00:00.000Z'),
        repeats_annually: false,
        is_closed: false,
        open_time: '07:30',
        close_time: '17:00',
      },
    ]);
    const result = await service.check({
      holiday: { holidayId, observedOn: '2037-12-07', isClosed: true },
    });

    expect(result.conflicts.map((row) => row.orderNumber)).toEqual(['WO-1']);
    expect(result.conflicts[0].reason).toBe('CLOSED');
  });

  it('rejects non-admin roles with 403', async () => {
    mockTenantContext.getAuthenticatedUser.mockReturnValue({
      userId: 'u-2',
      email: 's@example.com',
      tenantId: TENANT_ID,
      role: 'SALES',
    });
    await expect(
      service.check({ holiday: { observedOn: '2037-12-07' } }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(mockPrisma.workshopOrder.findMany).not.toHaveBeenCalled();
  });

  it('requires holiday or openingHours', async () => {
    await expect(service.check({})).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
