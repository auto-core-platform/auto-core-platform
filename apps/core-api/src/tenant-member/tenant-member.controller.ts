import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  InviteTenantMemberDto,
  ListTenantMembersQueryDto,
  TenantMemberInviteResponseDto,
  TenantMemberResponseDto,
  TenantMembersListResponseDto,
  UpdateTenantMemberDto,
} from './dto/tenant-member.dto.js';
import { TenantMemberService } from './tenant-member.service.js';

@ApiTags('tenant-members')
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
