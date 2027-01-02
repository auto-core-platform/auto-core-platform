import { describe, expect, it, vi } from 'vitest';
import {
  assertHandOverOdometerPlausible,
  assertReturnOdometerPlausible,
  findLoanerLastOdometer,
} from './loaner-odometer.helpers.js';

function tx(mileage: number | null, lastReturn: unknown) {
  return {
    vehicle: { findFirst: vi.fn().mockResolvedValue({ mileage }) },
    loanerBooking: { findFirst: vi.fn().mockResolvedValue(lastReturn) },
  };
}

describe('findLoanerLastOdometer', () => {
  it('uses the last return reading and its date when the vehicle record matches', async () => {
    const db = tx(18712, {
      odometer_in: 18712,
      returned_at: new Date('2026-12-06T10:00:00.000Z'),
    });
    await expect(
      findLoanerLastOdometer(db as never, 't1', 'lv-1', 'v-1'),
    ).resolves.toEqual({
      odometer: 18712,
      recordedAt: '2026-12-06T10:00:00.000Z',
    });
    expect(db.vehicle.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'v-1', tenant_id: 't1' } }),
    );
    expect(db.loanerBooking.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 't1' }),
      }),
    );
  });

  it('falls back to the newest return when the vehicle record has no mileage', async () => {
    const db = tx(null, {
      odometer_in: 18712,
      returned_at: new Date('2026-12-06T10:00:00.000Z'),
    });
    await expect(
      findLoanerLastOdometer(db as never, 't1', 'lv-1', 'v-1'),
    ).resolves.toEqual({
      odometer: 18712,
      recordedAt: '2026-12-06T10:00:00.000Z',
    });
  });

  it('is empty for a vehicle that was never measured', async () => {
    await expect(
      findLoanerLastOdometer(tx(null, null) as never, 't1', 'lv-1', 'v-1'),
    ).resolves.toEqual({ odometer: null, recordedAt: null });
  });
});

describe('assertHandOverOdometerPlausible', () => {
  it('accepts any reading without a last known one', () => {
    expect(() => assertHandOverOdometerPlausible(5, null, false)).not.toThrow();
  });

  it('rejects a reading below the last one and names the minimum', () => {
    expect(() => assertHandOverOdometerPlausible(1871, 18712, true)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'LOANER_ODOMETER_OUT_BELOW_LAST',
          minOdometer: '18712',
        }),
      }),
    );
  });

  it('asks for confirmation above 1000 km and accepts it once confirmed', () => {
    expect(() => assertHandOverOdometerPlausible(19713, 18712, false)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'LOANER_ODOMETER_JUMP_CONFIRM_REQUIRED',
          lastOdometer: '18712',
        }),
      }),
    );
    expect(() =>
      assertHandOverOdometerPlausible(19713, 18712, true),
    ).not.toThrow();
    expect(() =>
      assertHandOverOdometerPlausible(19712, 18712, false),
    ).not.toThrow();
  });
});

describe('assertReturnOdometerPlausible', () => {
  const handedOverAt = new Date('2026-12-06T08:00:00.000Z');
  const booking = {
    odometer_out: 10000,
    handed_over_at: handedOverAt,
    planned_from: handedOverAt,
  };
  const after = (days: number) =>
    new Date(handedOverAt.getTime() + days * 24 * 60 * 60 * 1000);

  it('accepts up to 1000 km per started loan day', () => {
    expect(() =>
      assertReturnOdometerPlausible(booking, 11000, after(1), undefined),
    ).not.toThrow();
    expect(() =>
      assertReturnOdometerPlausible(booking, 13000, after(2.5), undefined),
    ).not.toThrow();
  });

  it('asks for a confirmation above that and names distance and days', () => {
    try {
      assertReturnOdometerPlausible(booking, 101000, after(1), undefined);
      throw new Error('expected a rejection');
    } catch (error) {
      expect((error as { getResponse(): unknown }).getResponse()).toMatchObject(
        {
          code: 'LOANER_ODOMETER_IN_CONFIRM_REQUIRED',
          drivenKm: '91000',
          days: '1',
        },
      );
    }
  });

  it('accepts a confirmed reading and a loan without hand-over reading', () => {
    expect(() =>
      assertReturnOdometerPlausible(booking, 101000, after(1), true),
    ).not.toThrow();
    expect(() =>
      assertReturnOdometerPlausible(
        { ...booking, odometer_out: null },
        101000,
        after(1),
        undefined,
      ),
    ).not.toThrow();
  });
});
