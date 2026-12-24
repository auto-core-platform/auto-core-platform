import {
  UseGuards,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Put,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  SaveWorkshopSettingsResponseDto,
  UpdateWorkshopSettingsDto,
  WorkshopSettingsResponseDto,
} from './dto/workshop-settings.dto.js';
import { CopyFromSiteDto } from './dto/workshop-copy-from-site.dto.js';
import { WorkshopSettingsService } from './workshop-settings.service.js';
import { WorkshopSiteCopyService } from './workshop-site-copy.service.js';
import { PermissionGuard } from '../permissions/permission.guard.js';

@ApiTags('Workshop')
@Controller('workshop/settings')
@UseGuards(PermissionGuard)
export class WorkshopSettingsController {
  constructor(
    private readonly settingsService: WorkshopSettingsService,
    private readonly siteCopyService: WorkshopSiteCopyService,
  ) {}

  @Get()
  @ApiOperation({ operationId: 'WorkshopController_getSettings' })
  @ApiOkResponse({ type: WorkshopSettingsResponseDto })
  getSettings() {
    return this.settingsService.getSettings();
  }

  @Put()
  @ApiOperation({ operationId: 'WorkshopController_updateSettings' })
  @ApiOkResponse({ type: SaveWorkshopSettingsResponseDto })
  updateSettings(@Body() dto: UpdateWorkshopSettingsDto) {
    return this.settingsService.updateSettings(dto);
  }

  @Post('copy-from-site')
  @HttpCode(200)
  @ApiOperation({ operationId: 'WorkshopController_copyOpeningHoursFromSite' })
  @ApiOkResponse({ type: SaveWorkshopSettingsResponseDto })
  copyFromSite(@Body() dto: CopyFromSiteDto) {
    return this.siteCopyService.copyOpeningHours(dto.sourceSiteId);
  }
}
