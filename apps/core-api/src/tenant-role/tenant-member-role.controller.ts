import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  MemberRolesResponseDto,
  ReplaceMemberRolesDto,
} from './dto/tenant-role.dto.js';
import { TenantMemberRoleService } from './tenant-member-role.service.js';

@ApiTags('tenant-members')
@UseGuards(PermissionGuard)
@Controller('tenant-members')
export class TenantMemberRoleController {
  constructor(private readonly memberRoles: TenantMemberRoleService) {}

  @Get(':id/roles')
  @ApiOkResponse({ type: MemberRolesResponseDto })
  findRoles(@Param('id', ResourceIdPipe) id: string) {
    return this.memberRoles.find(id);
  }

  @Put(':id/roles')
  @ApiOkResponse({ type: MemberRolesResponseDto })
  replaceRoles(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: ReplaceMemberRolesDto,
  ) {
    return this.memberRoles.replace(id, dto);
  }
}
