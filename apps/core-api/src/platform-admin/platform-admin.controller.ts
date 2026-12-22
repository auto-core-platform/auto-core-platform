import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import { SuperAdminGuard } from '../auth/super-admin.guard.js';
import { AllowPlatformAdmin } from '../common/decorators/allow-platform-admin.decorator.js';
import {
  TenantMemberInviteResponseDto,
  TenantMemberResponseDto,
} from '../tenant-member/dto/tenant-member.dto.js';
import {
  CreatePlatformTenantDto,
  InvitePlatformTenantAdminDto,
  ListPlatformTenantsQueryDto,
  PlatformTenantListResponseDto,
  PlatformTenantMemberResponseDto,
  PlatformTenantResponseDto,
  UpdatePlatformTenantDto,
} from './dto/platform-tenant.dto.js';
import { PlatformTenantHistoryResponseDto } from './dto/platform-tenant-history.dto.js';
import { PlatformAdminService } from './platform-admin.service.js';

@ApiTags('platform-tenants')
@AllowPlatformAdmin()
@UseGuards(SuperAdminGuard)
@Controller('platform/tenants')
export class PlatformAdminController {
  constructor(private readonly platformAdminService: PlatformAdminService) {}

  @Get()
  @ApiOkResponse({ type: PlatformTenantListResponseDto })
  findAll(@Query() query: ListPlatformTenantsQueryDto) {
    return this.platformAdminService.findAll(query);
  }

  @Post()
  @ApiCreatedResponse({ type: PlatformTenantResponseDto })
  create(
    @Body() dto: CreatePlatformTenantDto,
    @Req() request: Request & { user: AuthenticatedUser },
  ) {
    return this.platformAdminService.create(dto, request.user);
  }

  @Get(':id/members')
  @ApiOkResponse({ type: [PlatformTenantMemberResponseDto] })
  listMembers(@Param('id', ResourceIdPipe) id: string) {
    return this.platformAdminService.listMembers(id);
  }

  @Post(':id/members/invite')
  @ApiCreatedResponse({ type: TenantMemberInviteResponseDto })
  inviteAdmin(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: InvitePlatformTenantAdminDto,
    @Req() request: Request & { user: AuthenticatedUser },
  ) {
    return this.platformAdminService.inviteAdmin(id, dto, request.user);
  }

  @Post(':id/members/:memberId/resend-invite')
  @ApiCreatedResponse({ type: TenantMemberInviteResponseDto })
  resendMemberInvite(
    @Param('id', ResourceIdPipe) id: string,
    @Param('memberId', ResourceIdPipe) memberId: string,
    @Req() request: Request & { user: AuthenticatedUser },
  ) {
    return this.platformAdminService.resendMemberInvite(
      id,
      memberId,
      request.user,
    );
  }

  @Post(':id/members/:memberId/reactivate')
  @ApiCreatedResponse({ type: TenantMemberResponseDto })
  reactivateMember(
    @Param('id', ResourceIdPipe) id: string,
    @Param('memberId', ResourceIdPipe) memberId: string,
    @Req() request: Request & { user: AuthenticatedUser },
  ) {
    return this.platformAdminService.reactivateMember(
      id,
      memberId,
      request.user,
    );
  }

  @Patch(':id')
  @ApiOkResponse({ type: PlatformTenantResponseDto })
  update(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: UpdatePlatformTenantDto,
    @Req() request: Request & { user: AuthenticatedUser },
  ) {
    return this.platformAdminService.update(id, dto, request.user);
  }

  @Get(':id/history')
  @ApiOkResponse({ type: PlatformTenantHistoryResponseDto })
  findHistory(@Param('id', ResourceIdPipe) id: string) {
    return this.platformAdminService.findHistory(id);
  }
}
