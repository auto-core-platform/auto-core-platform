import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import {
  sendSignedContract,
  VehiclePayableContractService,
} from '../payables/vehicle-payable-contract.service.js';
import {
  ANKAUFVERTRAG_LAWYER_CONFIRMED,
  ANKAUFVERTRAG_TEXT_VERSION,
} from './ankaufvertrag-text.js';
import { AnkaufvertragService } from './ankaufvertrag.service.js';
import {
  PurchaseContractStateDto,
  PurchaseContractTextDto,
  SavePurchaseContractDetailsDto,
} from './dto/purchase-contract.dto.js';
import { SignedContractUpload } from '../payables/signed-contract-upload.decorator.js';

@ApiTags('vehicle-purchases')
@UseGuards(PermissionGuard)
@Controller()
export class AnkaufvertragController {
  constructor(
    private readonly contracts: AnkaufvertragService,
    private readonly signedCopies: VehiclePayableContractService,
  ) {}

  /** Version of the contract wording, for the notice on the settings page. */
  @Get('vehicle-purchase-contract-text')
  @ApiOkResponse({ type: PurchaseContractTextDto })
  getText(): PurchaseContractTextDto {
    return {
      version: ANKAUFVERTRAG_TEXT_VERSION,
      lawyer_confirmed: ANKAUFVERTRAG_LAWYER_CONFIRMED,
    };
  }

  @Get('vehicle-purchases/:id/purchase-contract')
  @ApiOkResponse({ type: PurchaseContractStateDto })
  getState(@Param('id', ResourceIdPipe) id: string) {
    return this.contracts.getState(id);
  }

  @Put('vehicle-purchases/:id/purchase-contract/details')
  @ApiOkResponse({ type: PurchaseContractStateDto })
  saveDetails(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: SavePurchaseContractDetailsDto,
  ) {
    return this.contracts.saveDetails(id, dto);
  }

  @Post('vehicle-purchases/:id/purchase-contract/versions')
  @ApiCreatedResponse({ type: PurchaseContractStateDto })
  createVersion(@Param('id', ResourceIdPipe) id: string) {
    return this.contracts.createVersion(id);
  }

  @Get('vehicle-purchases/:id/purchase-contract/versions/:version/pdf')
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async getVersionPdf(
    @Param('id', ResourceIdPipe) id: string,
    @Param('version', ParseIntPipe) version: number,
  ): Promise<StreamableFile> {
    const pdf = await this.contracts.getVersionPdf(id, version);
    return new StreamableFile(pdf.body, {
      type: 'application/pdf',
      disposition: `inline; filename="${pdf.filename}"`,
    });
  }

  /** The signed copy can be stored before the car is received. */
  @Post('vehicle-purchases/:id/purchase-contract/signed-copy')
  @SignedContractUpload()
  @ApiCreatedResponse({ type: PurchaseContractStateDto })
  async uploadSignedCopy(
    @Param('id', ResourceIdPipe) id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    await this.signedCopies.upload(id, file, 'purchase');
    return this.contracts.getState(id);
  }

  @Get('vehicle-purchases/:id/purchase-contract/signed-copy')
  @ApiProduces('application/pdf', 'image/jpeg', 'image/png')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async downloadSignedCopy(
    @Param('id', ResourceIdPipe) id: string,
    @Res() res: Response,
  ) {
    await this.contracts.assertSignedCopyReadable(id);
    await sendSignedContract(
      res,
      await this.signedCopies.download(id, 'purchase'),
    );
  }
}
