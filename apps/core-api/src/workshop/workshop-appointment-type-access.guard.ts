import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import { ONLINE_BOOKING_DISABLED_CODE } from '../online-booking/online-booking.constants.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * AUT-2077: an order created with `appointmentTypeId` adds the type's task, so the caller needs the same right
 * as for reading the appointment types, and the tenant must have online booking on (the types belong to it).
 * Requests without a type are not affected.
 */
@Injectable()
export class WorkshopAppointmentTypeAccessGuard implements CanActivate {
  constructor(
    private readonly resolver: PermissionResolver,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthenticatedUser }>();
    const body = request.body as { appointmentTypeId?: unknown } | undefined;
    if (body?.appointmentTypeId === undefined) {
      return true;
    }
    const access = await this.resolver.resolveUser(request.user);
    if (!access?.permissions.has('online_booking.appointment_type.read')) {
      throw new ForbiddenException('Missing permission for appointment types.');
    }
    const tenant = await this.prisma.tenant.findFirst({
      where: { id: request.user?.tenantId },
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
