import { Controller, Get, Req, UnauthorizedException } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { MechanicAccessible } from '../common/decorators/mechanic-accessible.decorator.js';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import { MePermissionsResponseDto } from './me-permissions.dto.js';
import { buildMePermissions } from './me-permissions.js';
import { PermissionResolver } from './permission-resolver.js';

@ApiTags('me')
@Controller('me')
export class MePermissionsController {
  constructor(private readonly resolver: PermissionResolver) {}

  @Get('permissions')
  @MechanicAccessible()
  @ApiOperation({
    summary: 'Effective permissions of the signed-in member (ADR-0034)',
  })
  @ApiOkResponse({ type: MePermissionsResponseDto })
  async getPermissions(
    @Req() request: Request & { user: AuthenticatedUser },
  ): Promise<MePermissionsResponseDto> {
    const access = await this.resolver.resolveUser(request.user);
    if (!access || !request.user.tenantId) {
      throw new UnauthorizedException('Tenant session required.');
    }
    const { user } = request;
    return buildMePermissions(
      access,
      { tenantId: request.user.tenantId, userId: user.userId },
      {
        siteId: ('activeSiteId' in user ? user.activeSiteId : null) ?? null,
        siteAccess: await this.resolver.resolveSiteAccess(user),
      },
    );
  }
}
