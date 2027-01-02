import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { WorkshopAppointmentTypeAccessGuard } from './workshop-appointment-type-access.guard.js';

function build(opts: { permissions: string[]; onlineBooking: boolean }) {
  const resolver = {
    resolveUser: vi
      .fn()
      .mockResolvedValue({ permissions: new Set(opts.permissions) }),
  };
  const prisma = {
    tenant: {
      findFirst: vi
        .fn()
        .mockResolvedValue({ online_booking_enabled: opts.onlineBooking }),
    },
  };
  const guard = new WorkshopAppointmentTypeAccessGuard(
    resolver as never,
    prisma as never,
  );
  const context = (body: unknown) =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({ body, user: { tenantId: 'tenant-1' } }),
      }),
    }) as never;
  return { guard, resolver, prisma, context };
}

describe('WorkshopAppointmentTypeAccessGuard (AUT-2077)', () => {
  it('lets a request without a type pass without any lookup', async () => {
    const { guard, resolver, context } = build({
      permissions: [],
      onlineBooking: false,
    });
    await expect(guard.canActivate(context({}))).resolves.toBe(true);
    expect(resolver.resolveUser).not.toHaveBeenCalled();
  });

  it('denies a type without the read right', async () => {
    const { guard, context } = build({ permissions: [], onlineBooking: true });
    await expect(
      guard.canActivate(context({ appointmentTypeId: 'type-1' })),
    ).rejects.toThrow(ForbiddenException);
  });

  it('denies a type while online booking is off for the tenant', async () => {
    const { guard, prisma, context } = build({
      permissions: ['online_booking.appointment_type.read'],
      onlineBooking: false,
    });
    await expect(
      guard.canActivate(context({ appointmentTypeId: 'type-1' })),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.tenant.findFirst).toHaveBeenCalledWith({
      where: { id: 'tenant-1' },
      select: { online_booking_enabled: true },
    });
  });

  it('allows a type with the right and online booking on', async () => {
    const { guard, context } = build({
      permissions: ['online_booking.appointment_type.read'],
      onlineBooking: true,
    });
    await expect(
      guard.canActivate(context({ appointmentTypeId: 'type-1' })),
    ).resolves.toBe(true);
  });
});
