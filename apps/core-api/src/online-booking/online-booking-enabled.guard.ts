import { CanActivate, ForbiddenException, Injectable } from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ONLINE_BOOKING_DISABLED_CODE } from './online-booking.constants.js';

/** Denies the endpoint while the tenant flag `online_booking` is off (ADR-0041 §1). */
@Injectable()
export class OnlineBookingEnabledGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async canActivate(): Promise<boolean> {
    const tenantId = await this.tenantContext.getTenantId();
    const tenant = await this.prisma.tenant.findFirst({
      where: { id: tenantId },
      select: { online_booking_enabled: true },
    });
    if (!tenant?.online_booking_enabled) {
      throw new ForbiddenException({
        code: ONLINE_BOOKING_DISABLED_CODE,
        message: 'Online booking is not enabled for this tenant.',
      });
    }
    return true;
  }
}
