import { describe, expect, it, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import {
  VEHICLE_SALE_ON_LOAN,
  assertVehicleNotOnLoan,
} from './vehicle-sale.loaner.js';

describe('assertVehicleNotOnLoan (AUT-3982)', () => {
  const makeTx = (openBooking: unknown, loan: unknown) => ({
    vehicle: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    loanerBooking: {
      findFirst: vi
        .fn()
        .mockResolvedValueOnce(openBooking)
        .mockResolvedValueOnce(loan),
    },
  });
  const run = (tx: ReturnType<typeof makeTx>) =>
    assertVehicleNotOnLoan(tx as never, 'tenant-1', 'veh-1');

  it('does nothing for a car without an open loaner booking', async () => {
    const tx = makeTx(null, null);

    await expect(run(tx)).resolves.toBeUndefined();

    expect(tx.vehicle.updateMany).not.toHaveBeenCalled();
  });

  it('allows the sale of a loaner that is not out, reading only this tenant', async () => {
    const tx = makeTx({ id: 'b-1' }, null);

    await expect(run(tx)).resolves.toBeUndefined();

    expect(tx.loanerBooking.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          loaner_vehicle: { vehicle_id: 'veh-1' },
          status: 'HANDED_OVER',
        },
      }),
    );
  });

  it('refuses with the customer and the return date while the car is out', async () => {
    const tx = makeTx(
      { id: 'b-1' },
      {
        planned_to: new Date('2026-01-05T09:30:00.000Z'),
        customer: {
          first_name: 'Max',
          last_name: 'Muster',
          company_name: null,
        },
      },
    );

    const error = await run(tx).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: VEHICLE_SALE_ON_LOAN,
      customerName: 'Max Muster',
      returnDate: '05.01.2026 10:30',
    });
  });
});
