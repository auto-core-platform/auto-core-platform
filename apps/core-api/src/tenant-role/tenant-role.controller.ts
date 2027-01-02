import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  ArchiveTenantRoleDto,
  CreateTenantRoleDto,
  ListTenantRolesQueryDto,
  RoleTemplatesResponseDto,
  TenantRoleMembersResponseDto,
  TenantRoleResponseDto,
  TenantRolesListResponseDto,
  UpdateTenantRoleDto,
} from './dto/tenant-role.dto.js';
import { TenantRoleService } from './tenant-role.service.js';

@ApiTags('tenant-roles')
@UseGuards(PermissionGuard)
@Controller('tenant-roles')
export class TenantRoleController {
  constructor(private readonly roles: TenantRoleService) {}

  @Get()
  @ApiOkResponse({ type: TenantRolesListResponseDto })
  findAll(@Query() query: ListTenantRolesQueryDto) {
    return this.roles.findAll(query);
  }

  @Get('templates')
  @ApiOkResponse({ type: RoleTemplatesResponseDto })
  findTemplates() {
    return this.roles.findTemplates();
  }

  @Post()
  @ApiCreatedResponse({ type: TenantRoleResponseDto })
  create(@Body() dto: CreateTenantRoleDto) {
    return this.roles.create(dto);
  }

  @Get(':id/members')
  @ApiOkResponse({ type: TenantRoleMembersResponseDto })
  findMembers(@Param('id', ResourceIdPipe) id: string) {
    return this.roles.findMembers(id);
  }

  @Patch(':id')
  @ApiOkResponse({ type: TenantRoleResponseDto })
  update(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: UpdateTenantRoleDto,
  ) {
    return this.roles.update(id, dto);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @ApiOkResponse({ type: TenantRoleResponseDto })
  archive(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: ArchiveTenantRoleDto,
  ) {
    return this.roles.archive(id, dto.expectedVersion);
  }
}
