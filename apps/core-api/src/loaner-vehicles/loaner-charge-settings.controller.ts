import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { LoanerChargeSettingsDto } from './dto/loaner-charge.dto.js';
import { LoanerChargeSettingsService } from './loaner-charge-settings.service.js';

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop/loaner-charge-settings')
export class LoanerChargeSettingsController {
  constructor(private readonly settings: LoanerChargeSettingsService) {}

  @Get()
  @ApiOkResponse({ type: LoanerChargeSettingsDto })
  get() {
    return this.settings.get();
  }

  @Put()
  @ApiOkResponse({ type: LoanerChargeSettingsDto })
  update(@Body() dto: LoanerChargeSettingsDto) {
    return this.settings.update(dto);
  }
}
