import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  InviteTenantMemberDto,
  ListTenantMembersQueryDto,
  TenantMemberInviteResponseDto,
  TenantMemberResponseDto,
  TenantMemberSitesDto,
  TenantMembersListResponseDto,
  UpdateTenantMemberDto,
} from './dto/tenant-member.dto.js';
import { TenantMemberService } from './tenant-member.service.js';

@ApiTags('tenant-members')
@UseGuards(PermissionGuard)
@Controller('tenant-members')
export class TenantMemberController {
  constructor(private readonly tenantMemberService: TenantMemberService) {}

  @Get()
  @ApiOkResponse({ type: TenantMembersListResponseDto })
  findAll(@Query() query: ListTenantMembersQueryDto) {
    return this.tenantMemberService.findAll(query);
  }

  @Post('invite')
  @ApiCreatedResponse({ type: TenantMemberInviteResponseDto })
  invite(@Body() dto: InviteTenantMemberDto) {
    return this.tenantMemberService.invite(dto);
  }

  @Post(':id/resend-invite')
  @ApiCreatedResponse({ type: TenantMemberInviteResponseDto })
  resendInvite(@Param('id') id: string) {
    return this.tenantMemberService.resendInvite(id);
  }

  @Get(':id/sites')
  @ApiOkResponse({ type: TenantMemberSitesDto })
  getSites(@Param('id') id: string) {
    return this.tenantMemberService.getSites(id);
  }

  @Put(':id/sites')
  @ApiOkResponse({ type: TenantMemberSitesDto })
  setSites(@Param('id') id: string, @Body() dto: TenantMemberSitesDto) {
    return this.tenantMemberService.setSites(id, dto);
  }

  @Patch(':id')
  @ApiOkResponse({ type: TenantMemberResponseDto })
  update(@Param('id') id: string, @Body() dto: UpdateTenantMemberDto) {
    return this.tenantMemberService.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiNoContentResponse()
  remove(@Param('id') id: string) {
    return this.tenantMemberService.remove(id);
  }
}
