import { describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  applyPublicAppointment,
  maskPublicAppointment,
  maskPublicAppointmentArgs,
  publicAppointmentInputSchema,
  truncatePlate,
} from './pending-action-executor.public-appointment.js';

const input = {
  site_id: randomUUID(),
  bay_id: randomUUID(),
  duration_minutes: 60,
  scheduled_start_at: '2026-12-10T11:00:00.000Z',
  scheduled_end_at: '2026-12-10T12:00:00.000Z',
  customer: {
    name: 'Erika Beispiel',
    email: 'erika@example.com',
    phone: '+43 1 2',
  },
  vehicle: { plate: 'W 12345 X' },
  reported_issue: 'Bremsen quietschen',
};

describe('public appointment executor', () => {
  it('keeps only the first two plate characters', () => {
    expect(truncatePlate('w-12345 x')).toBe('W1');
  });

  it('masks name, email, phone, plate and issue in the proposal payload', () => {
    const masked = JSON.stringify(maskPublicAppointment(input));
    for (const secret of ['Erika', 'example.com', '+43', '12345', 'Bremsen']) {
      expect(masked).not.toContain(secret);
    }
    expect(masked).toContain(input.scheduled_start_at);
    expect(masked).toContain('"plate_prefix":"W1"');
  });

  it('masks the raw request arguments of a log row the same way', () => {
    const { bay_id: _bay, ...request } = input;
    const masked = JSON.stringify(maskPublicAppointmentArgs(request));
    expect(masked).not.toContain('Erika');
    expect(masked).not.toContain('example.com');
    expect(masked).toContain('"plate_prefix":"W1"');
    expect(maskPublicAppointmentArgs(null)).toEqual({});
  });

  it('rejects unknown fields so a partner cannot send bay, mechanic or price data through', () => {
    expect(
      publicAppointmentInputSchema.safeParse({
        ...input,
        mechanic_id: randomUUID(),
      }).success,
    ).toBe(false);
  });

  it('rethrows the bay conflict and passes the linked records and bay to the booking package', async () => {
    const prisma = {
      customer: {
        findMany: vi.fn().mockResolvedValue([{ id: 'customer-1' }]),
      },
      vehicle: {
        findFirst: vi.fn().mockResolvedValue({ id: 'vehicle-1' }),
      },
    };
    const conflict = new Error('bay taken');
    const applyPackage = vi.fn().mockRejectedValue(conflict);

    await expect(
      applyPublicAppointment(
        {
          prisma: prisma as never,
          tenantContext: { getTenantId: () => Promise.resolve('tenant-1') },
          workshopBookingPackage: { applyPackage },
        },
        input,
        { site_id: input.site_id },
      ),
    ).rejects.toBe(conflict);

    expect(applyPackage).toHaveBeenCalledWith(
      expect.objectContaining({
        customer_id: 'customer-1',
        vehicle_id: 'vehicle-1',
        bay_id: input.bay_id,
      }),
      { site_id: input.site_id },
      false,
      // An online request starts without a service adviser (AUT-4906).
      'none',
    );
  });

  it.each([
    ['Erika Beispiel', 'customer-erika'],
    ['Max Beispiel', 'customer-max'],
  ])(
    'AUT-4311: on a shared address books %s on the customer of that name',
    async (name, expected) => {
      const holder = (id: string, first_name: string) => ({
        id,
        first_name,
        last_name: 'Beispiel',
        company_name: null,
      });
      const prisma = {
        customer: {
          findMany: vi
            .fn()
            .mockResolvedValue([
              holder('customer-max', 'Max'),
              holder('customer-erika', 'Erika'),
            ]),
        },
        vehicle: {
          findFirst: vi.fn().mockResolvedValue({ id: 'vehicle-1' }),
        },
      };
      const applyPackage = vi.fn().mockRejectedValue(new Error('stop'));

      await expect(
        applyPublicAppointment(
          {
            prisma: prisma as never,
            tenantContext: { getTenantId: () => Promise.resolve('tenant-1') },
            workshopBookingPackage: { applyPackage },
          },
          { ...input, customer: { ...input.customer, name } },
          { site_id: input.site_id },
        ),
      ).rejects.toThrow('stop');

      expect(applyPackage.mock.calls[0][0]).toMatchObject({
        customer_id: expected,
      });
    },
  );
});
