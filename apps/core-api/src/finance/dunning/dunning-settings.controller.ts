import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { DunningEnabledGuard } from './dunning-enabled.guard.js';
import { DunningSettingsService } from './dunning-settings.service.js';
import {
  DunningSettingsResponseDto,
  UpdateDunningSettingsDto,
} from './dto/dunning-settings.dto.js';

@ApiTags('finance-dunning')
@Controller('finance/dunning')
@UseGuards(DunningEnabledGuard, PermissionGuard)
export class DunningSettingsController {
  constructor(private readonly settings: DunningSettingsService) {}

  @Get('settings')
  @ApiOkResponse({ type: DunningSettingsResponseDto })
  getSettings(): Promise<DunningSettingsResponseDto> {
    return this.settings.getSettings();
  }

  @Put('settings')
  @ApiOkResponse({ type: DunningSettingsResponseDto })
  updateSettings(
    @Body() dto: UpdateDunningSettingsDto,
  ): Promise<DunningSettingsResponseDto> {
    return this.settings.updateSettings(dto);
  }
}
