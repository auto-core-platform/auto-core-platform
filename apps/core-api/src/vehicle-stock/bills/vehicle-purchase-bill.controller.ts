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
  applyDecorators,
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
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { VehiclePayableDetailDto } from '../payables/dto/vehicle-payable.dto.js';
import { PurchaseInvoiceDocumentUploadInterceptor } from '../../purchase/purchase-invoice-document-upload.interceptor.js';
import { PURCHASE_DOCUMENT_MAX_BYTES } from '../../purchase/purchase-invoice-document.helpers.js';
import { sendSignedContract } from '../payables/vehicle-payable-contract.service.js';
import { VehiclePayableService } from '../payables/vehicle-payable.service.js';
import {
  MissingVehicleBillPageDto,
  MissingVehicleBillQueryDto,
  ReconcileVehiclePurchaseBillDto,
} from './dto/vehicle-purchase-bill.dto.js';
import { VehiclePurchaseBillService } from './vehicle-purchase-bill.service.js';

/** Multipart form of the bill: its PDF in `file`, the figures as text fields. */
function BillUpload() {
  return applyDecorators(
    UseInterceptors(
      PurchaseInvoiceDocumentUploadInterceptor,
      FileInterceptor('file', {
        limits: { fileSize: PURCHASE_DOCUMENT_MAX_BYTES, files: 1 },
      }),
    ),
    ApiConsumes('multipart/form-data'),
    ApiBody({
      schema: {
        type: 'object',
        required: [
          'file',
          'invoiceNumber',
          'invoiceDate',
          'net',
          'vat',
          'decision',
        ],
        properties: {
          file: {
            type: 'string',
            format: 'binary',
            description: 'PDF, at most 10 MB',
          },
          invoiceNumber: { type: 'string' },
          invoiceDate: { type: 'string', format: 'date' },
          net: { type: 'number' },
          vat: { type: 'number' },
          decision: { type: 'string', enum: ['ACCEPTED', 'COMPLAINT'] },
        },
      },
    }),
  );
}

@ApiTags('vehicle-purchase-bills')
@UseGuards(PermissionGuard)
@Controller('vehicle-purchase-bills')
export class VehiclePurchaseBillController {
  constructor(
    private readonly bills: VehiclePurchaseBillService,
    private readonly payables: VehiclePayableService,
  ) {}

  @Get('missing')
  @ApiOperation({ summary: 'Received cars without a supplier bill (AUT-4605)' })
  @ApiOkResponse({ type: MissingVehicleBillPageDto })
  missing(@Query() query: MissingVehicleBillQueryDto) {
    return this.bills.listMissing(query.page);
  }

  @Post(':purchaseId')
  @BillUpload()
  @ApiOkResponse({ type: VehiclePayableDetailDto })
  async reconcile(
    @Param('purchaseId', ResourceIdPipe) purchaseId: string,
    @Body() dto: ReconcileVehiclePurchaseBillDto,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    await this.bills.reconcile(purchaseId, dto, file);
    return this.payables.findOne(purchaseId);
  }

  @Get(':purchaseId/document')
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async document(
    @Param('purchaseId', ResourceIdPipe) purchaseId: string,
    @Res() res: Response,
  ) {
    await sendSignedContract(res, await this.bills.download(purchaseId));
  }
}
