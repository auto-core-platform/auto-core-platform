import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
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
import { sendSignedContract } from '../payables/vehicle-payable-contract.service.js';
import { SignedContractUpload } from '../payables/signed-contract-upload.decorator.js';
import {
  ReceiveVehiclePapersDto,
  SaveVehicleLoanDto,
  VehicleLoanViewDto,
} from './dto/vehicle-loan.dto.js';
import { VehicleLoanLetterService } from './vehicle-loan-letter.service.js';
import { VehicleLoanService } from './vehicle-loan.service.js';

@ApiTags('vehicle-purchases')
@UseGuards(PermissionGuard)
@Controller('vehicle-purchases/:id/loan')
export class VehicleLoanController {
  constructor(
    private readonly loans: VehicleLoanService,
    private readonly letters: VehicleLoanLetterService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Open financing of the car (AUT-4601)' })
  @ApiOkResponse({ type: VehicleLoanViewDto })
  view(@Param('id', ResourceIdPipe) id: string) {
    return this.loans.view(id);
  }

  @Put()
  @ApiOkResponse({ type: VehicleLoanViewDto })
  save(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: SaveVehicleLoanDto,
  ) {
    return this.loans.save(id, dto);
  }

  @Delete()
  @ApiOkResponse({ type: VehicleLoanViewDto })
  remove(@Param('id', ResourceIdPipe) id: string) {
    return this.loans.remove(id);
  }

  @Post('papers')
  @ApiOkResponse({ type: VehicleLoanViewDto })
  papers(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: ReceiveVehiclePapersDto,
  ) {
    return this.loans.receivePapers(id, dto.receivedOn);
  }

  @Post('letter')
  @SignedContractUpload()
  @ApiOkResponse({ type: VehicleLoanViewDto })
  async uploadLetter(
    @Param('id', ResourceIdPipe) id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    await this.letters.upload(id, file);
    return this.loans.view(id);
  }

  @Get('letter')
  @ApiProduces('application/pdf', 'image/jpeg', 'image/png')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async downloadLetter(
    @Param('id', ResourceIdPipe) id: string,
    @Res() res: Response,
  ) {
    await sendSignedContract(res, await this.letters.download(id));
  }
}
