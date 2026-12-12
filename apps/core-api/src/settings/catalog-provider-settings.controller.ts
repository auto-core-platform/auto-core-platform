import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { CatalogProviderSettingsService } from './catalog-provider-settings.service.js';
import {
  CatalogProviderSettingsResponseDto,
  CatalogProviderTestResponseDto,
  UpdateCatalogProviderSettingsDto,
} from './dto/catalog-provider-settings.dto.js';

@ApiTags('settings')
@Controller('settings/catalog-providers')
@UseGuards(PermissionGuard)
export class CatalogProviderSettingsController {
  constructor(
    private readonly catalogProviderSettingsService: CatalogProviderSettingsService,
  ) {}

  @Get()
  @ApiOkResponse({ type: CatalogProviderSettingsResponseDto })
  getSettings(): Promise<CatalogProviderSettingsResponseDto> {
    return this.catalogProviderSettingsService.getSettings();
  }

  @Patch()
  @ApiOkResponse({ type: CatalogProviderSettingsResponseDto })
  updateSettings(
    @Body() dto: UpdateCatalogProviderSettingsDto,
  ): Promise<CatalogProviderSettingsResponseDto> {
    return this.catalogProviderSettingsService.updateSettings(dto);
  }

  @Post('test-connection')
  @HttpCode(200)
  @ApiOkResponse({ type: CatalogProviderTestResponseDto })
  testConnection(): Promise<CatalogProviderTestResponseDto> {
    return this.catalogProviderSettingsService.testConnection();
  }
}
