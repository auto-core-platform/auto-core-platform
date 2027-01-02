import { describe, expect, it, vi } from 'vitest';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { ForbiddenException } from '@nestjs/common';
import { UpdateOnlineBookingSettingsDto } from './dto/online-booking.dto.js';
import { OnlineBookingService } from './online-booking.service.js';

async function errorsFor(body: Record<string, unknown>) {
  const dto = plainToInstance(UpdateOnlineBookingSettingsDto, body);
  return (await validate(dto)).map((e) => e.property);
}

describe('UpdateOnlineBookingSettingsDto rules', () => {
  it('accepts values inside the bounds', async () => {
    expect(
      await errorsFor({
        minLeadHours: 48,
        maxDaysAhead: 60,
        dailyOnlineCap: 10,
        onlineSharePercent: 70,
        holdTtlHours: 2,
      }),
    ).toEqual([]);
  });

  it.each([
    ['holdTtlHours', 1],
    ['holdTtlHours', 73],
    ['onlineSharePercent', 0],
    ['onlineSharePercent', 101],
    ['dailyOnlineCap', 0],
    ['maxDaysAhead', 0],
    ['minLeadHours', -1],
    ['minLeadHours', 1.5],
  ])('rejects %s = %s', async (field, value) => {
    expect(await errorsFor({ [field]: value })).toEqual([field]);
  });
});

describe('OnlineBookingService.updateSettings rules', () => {
  function build(role: string, enabled = true) {
    const row = {
      public_slug: 'werkstatt-ab12cd',
      min_lead_hours: 48,
      max_days_ahead: 42,
      daily_online_cap: 4,
      online_share_percent: 50,
      hold_ttl_hours: 24,
    };
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const prisma = {
      tenant: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ online_booking_enabled: enabled }),
      },
      workshopBookingRequest: { count: vi.fn().mockResolvedValue(0) },
      site: {
        findMany: vi.fn().mockResolvedValue([{ id: 's1', name: 'Wien' }]),
        findFirst: vi.fn().mockResolvedValue({ slot_minutes: 30 }),
      },
      workshopOnlineBookingSettings: {
        findFirst: vi.fn().mockResolvedValue(row),
        findMany: vi
          .fn()
          .mockResolvedValue([{ site_id: 's1', public_slug: row.public_slug }]),
        updateMany,
      },
    };
    const service = new OnlineBookingService(
      prisma as never,
      {
        getTenantId: vi.fn().mockResolvedValue('t1'),
        getAuthenticatedUser: () => ({ role }),
      } as never,
      {
        findSiteId: vi.fn().mockResolvedValue('s1'),
        getSiteId: vi.fn().mockResolvedValue('s1'),
      } as never,
      {} as never,
    );
    return { service, updateMany };
  }

  it('writes the rules scoped to tenant and site and returns them', async () => {
    const { service, updateMany } = build('OWNER');
    const result = await service.updateSettings({
      minLeadHours: 48,
      holdTtlHours: 12,
    });
    expect(updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 't1', site_id: 's1' },
      data: { min_lead_hours: 48, hold_ttl_hours: 12 },
    });
    expect(result.slotMinutes).toBe(30);
    expect(result.rules).toEqual({
      minLeadHours: 48,
      maxDaysAhead: 42,
      dailyOnlineCap: 4,
      onlineSharePercent: 50,
      holdTtlHours: 24,
    });
  });

  it('does not touch the rules when none are sent', async () => {
    const { service, updateMany } = build('OWNER');
    await service.updateSettings({});
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('refuses roles without manage rights', async () => {
    const { service, updateMany } = build('SALES');
    await expect(
      service.updateSettings({ minLeadHours: 48 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('refuses while online booking is off', async () => {
    const { service, updateMany } = build('OWNER', false);
    await expect(
      service.updateSettings({ minLeadHours: 48 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(updateMany).not.toHaveBeenCalled();
  });
});
