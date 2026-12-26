import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Put,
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
  ApiCreatedResponse,
  ApiOkResponse,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { PurchaseInvoiceDocumentUploadInterceptor } from '../../purchase/purchase-invoice-document-upload.interceptor.js';
import { PURCHASE_DOCUMENT_MAX_BYTES } from '../../purchase/purchase-invoice-document.helpers.js';
import { sendSignedContract } from '../payables/vehicle-payable-contract.service.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import {
  CancelVehicleOrderDto,
  ChangeVehicleOrderDateDto,
  CreateVehicleOrderDto,
  SetVehicleOrderCustomerDto,
  UpdateVehicleOrderDto,
  UploadVehicleOrderDocumentDto,
  VehicleOrderDetailDto,
  VehicleOrderListDto,
  VehicleOrderListQueryDto,
} from './vehicle-order.dto.js';
import { VehicleOrderCustomerService } from './vehicle-order-customer.service.js';
import { VehicleOrderDocumentService } from './vehicle-order-document.service.js';
import { VehicleOrderService } from './vehicle-order.service.js';

@ApiTags('vehicle-orders')
@UseGuards(PermissionGuard)
@Controller('vehicle-orders')
export class VehicleOrderController {
  constructor(
    private readonly orders: VehicleOrderService,
    private readonly customers: VehicleOrderCustomerService,
    private readonly documents: VehicleOrderDocumentService,
  ) {}

  @Get()
  @ApiOkResponse({ type: VehicleOrderListDto })
  findAll(@Query() query: VehicleOrderListQueryDto) {
    return this.orders.findAll(query);
  }

  @Get(':id')
  @ApiOkResponse({ type: VehicleOrderDetailDto })
  findOne(@Param('id') id: string) {
    return this.orders.findOne(id);
  }

  @Post()
  @ApiCreatedResponse({ type: VehicleOrderDetailDto })
  create(@Body() dto: CreateVehicleOrderDto) {
    return this.orders.create(dto);
  }

  @Patch(':id')
  @ApiOkResponse({ type: VehicleOrderDetailDto })
  update(@Param('id') id: string, @Body() dto: UpdateVehicleOrderDto) {
    return this.orders.update(id, dto);
  }

  @Post(':id/order')
  @ApiCreatedResponse({ type: VehicleOrderDetailDto })
  markOrdered(@Param('id') id: string) {
    return this.orders.markOrdered(id);
  }

  @Post(':id/dates')
  @ApiCreatedResponse({ type: VehicleOrderDetailDto })
  changeDate(@Param('id') id: string, @Body() dto: ChangeVehicleOrderDateDto) {
    return this.orders.changeDate(id, dto);
  }

  @Post(':id/cancel')
  @ApiCreatedResponse({ type: VehicleOrderDetailDto })
  cancel(@Param('id') id: string, @Body() dto: CancelVehicleOrderDto) {
    return this.orders.cancel(id, dto.reason, dto.deposit_checked);
  }

  @Put(':id/customer')
  @ApiOkResponse({ type: VehicleOrderDetailDto })
  setCustomer(
    @Param('id') id: string,
    @Body() dto: SetVehicleOrderCustomerDto,
  ) {
    return this.customers.setCustomer(id, dto);
  }

  @Post(':id/withdraw')
  @ApiCreatedResponse({ type: VehicleOrderDetailDto })
  withdraw(@Param('id') id: string, @Body() dto: CancelVehicleOrderDto) {
    return this.customers.withdraw(id, dto.reason, dto.deposit_checked);
  }

  @Post(':id/reopen')
  @ApiCreatedResponse({ type: VehicleOrderDetailDto })
  reopen(@Param('id') id: string, @Body() dto: CancelVehicleOrderDto) {
    return this.customers.reopen(id, dto.reason);
  }

  @Post(':id/documents')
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
      required: ['file', 'signed_on'],
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'Signed order as PDF, at most 10 MB',
        },
        signed_on: { type: 'string', format: 'date' },
      },
    },
  })
  @ApiCreatedResponse({ type: VehicleOrderDetailDto })
  uploadDocument(
    @Param('id') id: string,
    @Body() dto: UploadVehicleOrderDocumentDto,
    @UploadedFile() file?: { buffer?: Buffer },
  ) {
    return this.documents.upload(id, dto.signed_on, file?.buffer);
  }

  @Get(':id/documents/:documentId')
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async downloadDocument(
    @Param('id') id: string,
    @Param('documentId') documentId: string,
    @Res() res: Response,
  ): Promise<void> {
    await sendSignedContract(
      res,
      await this.documents.download(id, documentId),
    );
  }

  @Post(':id/copy')
  @ApiCreatedResponse({ type: VehicleOrderDetailDto })
  copy(@Param('id') id: string) {
    return this.orders.copy(id);
  }
}
