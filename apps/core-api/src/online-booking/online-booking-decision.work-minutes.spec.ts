import { describe, expect, it, vi } from 'vitest';
import { OnlineBookingDecisionService } from './online-booking-decision.service.js';

/** Held Mon 2030-03-04, 08:00-14:00 Vienna. */
const HELD = {
  id: 'request-1',
  customer_name: 'Max Muster',
  email: 'max@example.com',
  email_normalized: 'max@example.com',
  plate: 'W 1 AA',
  plate_normalized: 'W1AA',
  phone: null,
  vehicle_label: null,
  message: null,
  appointment_type: { name: 'Big service' },
  bay: { name: 'Bay 1' },
  bay_id: 'bay-1',
  scheduled_start_at: new Date('2030-03-04T07:00:00Z'),
  scheduled_end_at: new Date('2030-03-04T13:00:00Z'),
  hold_expires_at: new Date('2030-03-02T09:00:00Z'),
};

function build(pause: { break_start: string; break_end: string } | null) {
  const none = { findMany: vi.fn().mockResolvedValue([]) };
  const prisma = {
    workshopBookingRequest: { findMany: vi.fn().mockResolvedValue([HELD]) },
    workshopOpeningHour: {
      findMany: vi.fn().mockResolvedValue([
        {
          weekday: 1,
          is_closed: false,
          open_time: '07:30',
          close_time: '17:00',
          ...pause,
        },
      ]),
    },
    workshopHoliday: none,
    site: { findFirst: vi.fn().mockResolvedValue(null) },
    workshopOrder: none,
    customer: none,
    vehicle: none,
  };
  const service = new OnlineBookingDecisionService(
    ...([
      prisma,
      { getTenantId: vi.fn().mockResolvedValue('tenant-1') },
      { getSiteId: vi.fn().mockResolvedValue('site-1') },
    ] as unknown as ConstructorParameters<typeof OnlineBookingDecisionService>),
  );
  return { service, prisma };
}

describe('OnlineBookingDecisionService.list work minutes (AUT-3440)', () => {
  it.each([
    { pause: { break_start: '12:00', break_end: '13:00' }, minutes: 300 },
    { pause: null, minutes: 360 },
  ])(
    'WHEN a request is held 08:00-14:00 THEN it lists $minutes work minutes',
    async ({ pause, minutes }) => {
      const { service, prisma } = build(pause);

      const result = await service.list(new Date('2030-03-01T09:00:00Z'));

      expect(result.items[0]?.workMinutes).toBe(minutes);
      expect(prisma.workshopOpeningHour.findMany).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-1', site_id: 'site-1' },
      });
    },
  );
});
