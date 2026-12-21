import {
  UseGuards,
  Controller,
  Get,
  Header,
  Param,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import type { Response } from 'express';
import {
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { VehicleListingExportService } from './vehicle-listing-export.service.js';
import { VehicleListingExportValidationResponseDto } from './dto/vehicle-listing-export-validation.dto.js';
import { RequireCapability } from '../../common/country-pack/effective-capabilities.guard.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';

@ApiTags('vehicle-stock')
@Controller('vehicle-stock/:vehicleId/listing/export')
@UseGuards(PermissionGuard)
export class VehicleListingExportController {
  constructor(private readonly listingExports: VehicleListingExportService) {}

  @Get('validate')
  @ApiOperation({
    summary:
      'Validate listing export readiness and serializer rules per portal channel',
  })
  @ApiOkResponse({ type: VehicleListingExportValidationResponseDto })
  validate(@Param('vehicleId', ResourceIdPipe) vehicleId: string) {
    return this.listingExports.validateListingExport(vehicleId);
  }

  @Get('download')
  @RequireCapability('willhabenExport', { profile: 'WILLHABEN_GENERIC_V1' })
  @ApiOperation({
    summary:
      'Download a reference listing export package (CSV + images ZIP) for the active stock cycle',
  })
  @ApiQuery({
    name: 'profile',
    required: true,
    description:
      'Listing serializer profile code (e.g. MOBILE_DE_REFERENCE_V1)',
  })
  @ApiProduces('application/zip')
  @Header('Cache-Control', 'no-store')
  async download(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Query('profile') profile: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.listingExports.downloadListingPackage(
      vehicleId,
      profile,
    );
    const safeFilename = file.filename.replace(/["\r\n]+/g, '_');

    res.setHeader('X-Checksum-SHA256', file.sha256);
    res.setHeader('Digest', `SHA-256=${file.sha256}`);

    return new StreamableFile(file.bytes, {
      type: 'application/zip',
      disposition: `attachment; filename="${safeFilename}"`,
      length: file.byteLength,
    });
  }
}
