import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { PurchaseInvoiceDocumentUploadInterceptor } from '../../purchase/purchase-invoice-document-upload.interceptor.js';
import { PURCHASE_DOCUMENT_MAX_BYTES } from '../../purchase/purchase-invoice-document.helpers.js';
import {
  CancelVehiclePayablePaymentDto,
  RecordVehiclePayablePaymentDto,
  VehiclePayableDetailDto,
  VehiclePayableListQueryDto,
  VehiclePayablePageDto,
} from './dto/vehicle-payable.dto.js';
import { VehiclePayableContractService } from './vehicle-payable-contract.service.js';
import { VehiclePayableService } from './vehicle-payable.service.js';

@ApiTags('vehicle-purchase-payables')
@UseGuards(PermissionGuard)
@Controller('vehicle-purchase-payables')
export class VehiclePayableController {
  constructor(
    private readonly payables: VehiclePayableService,
    private readonly contracts: VehiclePayableContractService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Payables of received vehicle purchases (AUT-4417)',
  })
  @ApiOkResponse({ type: VehiclePayablePageDto })
  list(@Query() query: VehiclePayableListQueryDto) {
    return this.payables.list(query);
  }

  @Get(':id')
  @ApiOkResponse({ type: VehiclePayableDetailDto })
  findOne(@Param('id', ResourceIdPipe) id: string) {
    return this.payables.findOne(id);
  }

  @Post(':id/payments')
  @ApiOkResponse({ type: VehiclePayableDetailDto })
  pay(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: RecordVehiclePayablePaymentDto,
  ) {
    return this.payables.record(id, dto);
  }

  @Post(':id/payments/:paymentId/cancel')
  @ApiOkResponse({ type: VehiclePayableDetailDto })
  cancelPayment(
    @Param('id', ResourceIdPipe) id: string,
    @Param('paymentId', ResourceIdPipe) paymentId: string,
    @Body() dto: CancelVehiclePayablePaymentDto,
  ) {
    return this.payables.cancelPayment(id, paymentId, dto.reason);
  }

  @Post(':id/contract')
  @UseInterceptors(
    PurchaseInvoiceDocumentUploadInterceptor,
    FileInterceptor('file', {
      limits: { fileSize: PURCHASE_DOCUMENT_MAX_BYTES, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'PDF, JPG or PNG, at most 10 MB',
        },
      },
    },
  })
  async uploadContract(
    @Param('id', ResourceIdPipe) id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    await this.contracts.upload(id, file);
    return this.payables.findOne(id);
  }

  @Get(':id/contract')
  @ApiProduces('application/pdf', 'image/jpeg', 'image/png')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async downloadContract(
    @Param('id', ResourceIdPipe) id: string,
    @Res() res: Response,
  ) {
    const { stream, filename, contentType } = await this.contracts.download(id);
    res.set({
      'Content-Type': contentType,
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    });
    await pipeline(stream, res);
  }
}
