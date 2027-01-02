import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  StreamableFile,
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
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PURCHASE_DOCUMENT_MAX_BYTES } from '../purchase/purchase-invoice-document.helpers.js';
import {
  ApproveRepairOrderTermsDto,
  PrintRepairOrderDto,
  RepairOrderIdResponseDto,
  RepairOrderScanDto,
  RepairOrderStateDto,
  RepairOrderTermsResponseDto,
  RepairOrderWaiverDto,
  SignRepairOrderDto,
} from './dto/workshop-repair-order.dto.js';
import { WorkshopRepairOrderTermsService } from './workshop-repair-order-terms.service.js';
import {
  WorkshopRepairOrderService,
  type RepairOrderUpload,
} from './workshop-repair-order.service.js';

/** The repair order the customer signs at drop-off (AUT-4909). Rights as for the check-in. */
@ApiTags('Workshop')
@Controller('workshop/orders/:orderId/repair-orders')
@UseGuards(PermissionGuard)
export class WorkshopRepairOrderController {
  constructor(private readonly repairOrders: WorkshopRepairOrderService) {}

  @Get()
  @ApiOkResponse({ type: RepairOrderStateDto })
  get(
    @Param('orderId', ResourceIdPipe) orderId: string,
  ): Promise<RepairOrderStateDto> {
    return this.repairOrders.getState(orderId);
  }

  @Post('sign')
  @ApiCreatedResponse({ type: RepairOrderIdResponseDto })
  sign(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Body() dto: SignRepairOrderDto,
  ): Promise<RepairOrderIdResponseDto> {
    return this.repairOrders.sign(orderId, dto);
  }

  @Post('print')
  @ApiCreatedResponse({ type: RepairOrderIdResponseDto })
  print(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Body() dto: PrintRepairOrderDto,
  ): Promise<RepairOrderIdResponseDto> {
    return this.repairOrders.print(orderId, dto);
  }

  @Post('waiver')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: RepairOrderStateDto })
  waive(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Body() dto: RepairOrderWaiverDto,
  ): Promise<RepairOrderStateDto> {
    return this.repairOrders.waive(orderId, dto);
  }

  @Post(':id/scan')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: PURCHASE_DOCUMENT_MAX_BYTES },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'signedByName'],
      properties: {
        file: { type: 'string', format: 'binary' },
        signedByName: { type: 'string', maxLength: 200 },
      },
    },
  })
  @ApiCreatedResponse({ type: RepairOrderIdResponseDto })
  uploadScan(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: RepairOrderScanDto,
    @UploadedFile() file?: RepairOrderUpload,
  ): Promise<RepairOrderIdResponseDto> {
    return this.repairOrders.uploadScan(orderId, id, dto, file);
  }

  @Get(':id/pdf')
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async getPdf(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<StreamableFile> {
    const { filename, pdf } = await this.repairOrders.getPdf(orderId, id);
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      disposition: `inline; filename="${filename}"`,
      length: pdf.length,
    });
  }

  @Get(':id/scan')
  @ApiProduces('application/pdf', 'image/jpeg', 'image/png')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async getScan(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<StreamableFile> {
    const scan = await this.repairOrders.getScan(orderId, id);
    return new StreamableFile(scan.stream, {
      type: scan.contentType,
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(scan.filename)}`,
    });
  }
}

/** The terms text of one legal entity; settings rights, as for the loan terms. */
@ApiTags('Workshop')
@Controller('workshop/repair-order-terms')
@UseGuards(PermissionGuard)
export class WorkshopRepairOrderTermsController {
  constructor(private readonly terms: WorkshopRepairOrderTermsService) {}

  @Get()
  @ApiOkResponse({ type: RepairOrderTermsResponseDto })
  getCurrent(
    @Query('legalEntityId', ResourceIdPipe) legalEntityId: string,
  ): Promise<RepairOrderTermsResponseDto> {
    return this.terms.getCurrent(legalEntityId);
  }

  @Post()
  @ApiCreatedResponse({ type: RepairOrderTermsResponseDto })
  approve(
    @Query('legalEntityId', ResourceIdPipe) legalEntityId: string,
    @Body() dto: ApproveRepairOrderTermsDto,
  ): Promise<RepairOrderTermsResponseDto> {
    return this.terms.approve(legalEntityId, dto);
  }
}
