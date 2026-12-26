import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiExtraModels,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { RequireCapability } from '../../common/country-pack/effective-capabilities.guard.js';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { PurchaseInvoiceDocumentUploadInterceptor } from '../../purchase/purchase-invoice-document-upload.interceptor.js';
import { PURCHASE_DOCUMENT_MAX_BYTES } from '../../purchase/purchase-invoice-document.helpers.js';
import {
  RecordVehicleNovaStatusDto,
  VehicleNovaStatusDto,
} from './dto/vehicle-nova-status.dto.js';
import { VehicleNovaStatusService } from './vehicle-nova-status.service.js';

/** AUT-4568: whether NoVA was already paid for a car. Austrian companies only. */
@ApiTags('vehicle-nova-status')
@UseGuards(PermissionGuard)
@RequireCapability('nova')
@Controller('vehicle-stock/:vehicleId/nova-status')
export class VehicleNovaStatusController {
  constructor(private readonly nova: VehicleNovaStatusService) {}

  @Get()
  @ApiOperation({ summary: 'NoVA status and history of a stock car' })
  @ApiOkResponse({ type: VehicleNovaStatusDto })
  get(@Param('vehicleId', ResourceIdPipe) vehicleId: string) {
    return this.nova.get(vehicleId);
  }

  @Post()
  @UseInterceptors(
    PurchaseInvoiceDocumentUploadInterceptor,
    FileInterceptor('file', {
      limits: { fileSize: PURCHASE_DOCUMENT_MAX_BYTES, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiExtraModels(RecordVehicleNovaStatusDto)
  @ApiBody({
    schema: {
      allOf: [
        { $ref: getSchemaPath(RecordVehicleNovaStatusDto) },
        {
          type: 'object',
          properties: {
            file: {
              type: 'string',
              format: 'binary',
              description: 'PDF, JPG or PNG, at most 10 MB; only with PAID',
            },
          },
        },
      ],
    },
  })
  @ApiOkResponse({ type: VehicleNovaStatusDto })
  record(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Body() dto: RecordVehicleNovaStatusDto,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return this.nova.record(vehicleId, dto, file);
  }

  @Get(':entryId/document')
  @ApiProduces('application/pdf', 'image/jpeg', 'image/png')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async downloadDocument(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Param('entryId', ResourceIdPipe) entryId: string,
    @Res() res: Response,
  ) {
    const { stream, filename, contentType } = await this.nova.download(
      vehicleId,
      entryId,
    );
    res.set({
      'Content-Type': contentType,
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    });
    await pipeline(stream, res);
  }
}
