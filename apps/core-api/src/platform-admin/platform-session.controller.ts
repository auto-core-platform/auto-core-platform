import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import { SuperAdminGuard } from '../auth/super-admin.guard.js';
import { AllowPlatformAdmin } from '../common/decorators/allow-platform-admin.decorator.js';
import { PlatformSessionResponseDto } from './dto/platform-session.dto.js';

/**
 * AUT-1504: lets a super admin without an active tenant membership (e.g. the own tenant was
 * deactivated) load the platform area, so they can always reactivate a tenant.
 */
@ApiTags('platform-tenants')
@AllowPlatformAdmin()
@UseGuards(SuperAdminGuard)
@Controller('platform/session')
export class PlatformSessionController {
  @Get()
  @ApiOkResponse({ type: PlatformSessionResponseDto })
  getSession(
    @Req() request: Request & { user: AuthenticatedUser },
  ): PlatformSessionResponseDto {
    const { userId, email, platformRole } = request.user;
    return { userId, email, platformRole: platformRole ?? 'SUPER_ADMIN' };
  }
}
