import { describe, expect, it, vi } from 'vitest';
import { purgeExpiredLoanerBookingDrivers } from './loaner-booking-driver-purge.js';

const now = new Date();

/** Returned loans past 30 days, none past the driver retention. */
function prismaWith(notes: {
  damage_notes_out: string | null;
  damage_notes_in: string | null;
}) {
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const findMany = vi
    .fn()
    .mockResolvedValueOnce([{ id: 'b1', ...notes }])
    .mockResolvedValue([]);
  return {
    updateMany,
    prisma: {
      loanerBooking: { findMany },
      loanerBookingDriver: { updateMany },
    } as never,
  };
}

describe('purgeExpiredLoanerBookingDrivers: damage noted as text (AUT-3990)', () => {
  it.each([
    ['a new text at return', null, 'Delle Tür links'],
    ['a changed text at return', 'Kratzer Heck', 'Kratzer Heck, Delle'],
  ])('keeps the licence data for %s', async (_, out, returned) => {
    const { prisma, updateMany } = prismaWith({
      damage_notes_out: out,
      damage_notes_in: returned,
    });

    await expect(
      purgeExpiredLoanerBookingDrivers(prisma, 't1', now),
    ).resolves.toBe(0);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['no text', null, null],
    ['a blank text', null, '  '],
    ['the hand-over text repeated', 'Kratzer Heck', ' Kratzer Heck '],
  ])('removes the licence data for %s', async (_, out, returned) => {
    const { prisma, updateMany } = prismaWith({
      damage_notes_out: out,
      damage_notes_in: returned,
    });

    await purgeExpiredLoanerBookingDrivers(prisma, 't1', now);

    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 't1',
          booking_id: { in: ['b1'] },
        }),
        data: {
          licence_class: null,
          licence_valid_until: null,
          licence_no_expiry: false,
        },
      }),
    );
  });
});
