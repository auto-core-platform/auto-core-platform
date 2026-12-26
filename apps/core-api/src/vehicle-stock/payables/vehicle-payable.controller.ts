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
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import {
  CancelVehiclePayablePaymentDto,
  PayVehicleLoanDto,
  RecordVehiclePayablePaymentDto,
  VehiclePayableDetailDto,
  VehiclePayableListQueryDto,
  VehiclePayablePageDto,
} from './dto/vehicle-payable.dto.js';
import {
  sendSignedContract,
  VehiclePayableContractService,
} from './vehicle-payable-contract.service.js';
import { VehiclePayableService } from './vehicle-payable.service.js';
import { SignedContractUpload } from './signed-contract-upload.decorator.js';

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

  @Post(':id/loan/payment')
  @ApiOperation({
    summary: 'Record the payment to the bank; ACP moves no money (AUT-4601)',
  })
  @ApiOkResponse({ type: VehiclePayableDetailDto })
  payBank(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: PayVehicleLoanDto,
  ) {
    return this.payables.payBank(id, dto.paidAt);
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
  @SignedContractUpload()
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
    await sendSignedContract(res, await this.contracts.download(id));
  }
}
