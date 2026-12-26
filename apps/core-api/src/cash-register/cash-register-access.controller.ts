import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { CashRegisterSettingsService } from './cash-register-settings.service.js';
import {
  CashRegisterUsersDto,
  SetCashRegisterUsersDto,
} from './dto/cash-access.dto.js';
import { CashLimitsDto } from './dto/cash-register.dto.js';

@ApiTags('cash-registers')
@UseGuards(PermissionGuard)
@Controller('sites/:siteId/cash-registers')
export class CashRegisterAccessController {
  constructor(private readonly settings: CashRegisterSettingsService) {}

  @Put('limits')
  @ApiOperation({
    summary: 'Change the cash limits of the company (OWNER/ADMIN)',
  })
  @ApiOkResponse({ type: CashLimitsDto })
  updateLimits(@Param('siteId') siteId: string, @Body() dto: CashLimitsDto) {
    return this.settings.updateLimits(siteId, dto);
  }

  @Get(':registerId/users')
  @ApiOperation({
    summary: 'Who may use a register (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiOkResponse({ type: CashRegisterUsersDto })
  listUsers(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
  ) {
    return this.settings.getUsers(siteId, registerId);
  }

  @Put(':registerId/users')
  @ApiOperation({ summary: 'Set who may use a register (OWNER/ADMIN)' })
  @ApiOkResponse({ type: CashRegisterUsersDto })
  setUsers(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
    @Body() dto: SetCashRegisterUsersDto,
  ) {
    return this.settings.setUsers(siteId, registerId, dto.userIds);
  }
}
