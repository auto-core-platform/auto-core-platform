import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequireCapability } from '../common/country-pack/effective-capabilities.guard.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  ConvertHuAuServiceDatesDto,
  ConvertHuAuServiceDatesResponseDto,
  HuAuServiceDatesResponseDto,
  ListHuAuServiceDatesQueryDto,
} from './dto/vehicle-hu-au.dto.js';
import { VehicleHuAuConversionService } from './vehicle-hu-au-conversion.service.js';

/** AUT-4309: turn dates imported as SERVICE into German HU/AU dates. */
@ApiTags('Vehicles')
@Controller('vehicles/hu-au')
@UseGuards(PermissionGuard)
@RequireCapability('huAu')
export class VehicleHuAuController {
  constructor(private readonly conversion: VehicleHuAuConversionService) {}

  @Get('service-dates')
  @ApiOperation({
    summary: 'Preview the imported SERVICE dates that can become HU/AU dates',
  })
  @ApiOkResponse({ type: HuAuServiceDatesResponseDto })
  previewServiceDates(@Query() query: ListHuAuServiceDatesQueryDto) {
    return this.conversion.preview(query.search);
  }

  @Post('service-dates/convert')
  @ApiOperation({ summary: 'Convert the selected SERVICE dates to HU/AU' })
  @ApiOkResponse({ type: ConvertHuAuServiceDatesResponseDto })
  convertServiceDates(@Body() body: ConvertHuAuServiceDatesDto) {
    return this.conversion.convert(body.notice_ids);
  }
}
