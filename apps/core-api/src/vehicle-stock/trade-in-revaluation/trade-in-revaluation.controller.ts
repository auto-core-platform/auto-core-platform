import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Res,
  StreamableFile,
  UploadedFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiOkResponse,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { PURCHASE_DOCUMENT_MAX_BYTES } from '../../purchase/purchase-invoice-document.helpers.js';
import { PurchaseInvoiceDocumentUploadInterceptor } from '../../purchase/purchase-invoice-document-upload.interceptor.js';
import { sendSignedContract } from '../payables/vehicle-payable-contract.service.js';
import {
  ProposeTradeInValueDto,
  SaveTradeInArrivalDto,
  TakeOutTradeInDto,
  TradeInValueStateDto,
} from './dto/trade-in-revaluation.dto.js';
import { TradeInRevaluationApplyService } from './trade-in-revaluation-apply.service.js';
import { TradeInRevaluationService } from './trade-in-revaluation.service.js';
import { TradeInStatementService } from './trade-in-statement.service.js';

const MAX_PHOTOS = 6;
const binary = { type: 'string', format: 'binary' } as const;

/** AUT-4602: a trade-in that is worse than described when it is handed over. */
@ApiTags('vehicle-sales')
@UseGuards(PermissionGuard)
@Controller('vehicle-sales/:id/trade-in-value')
export class TradeInRevaluationController {
  constructor(
    private readonly revaluations: TradeInRevaluationService,
    private readonly applying: TradeInRevaluationApplyService,
    private readonly statements: TradeInStatementService,
  ) {}

  @Get()
  @ApiOkResponse({ type: TradeInValueStateDto })
  getState(@Param('id') id: string) {
    return this.revaluations.getState(id);
  }

  @Put('arrival')
  @ApiOkResponse({ type: TradeInValueStateDto })
  saveArrival(@Param('id') id: string, @Body() dto: SaveTradeInArrivalDto) {
    return this.revaluations.saveArrival(id, dto);
  }

  @Post('proposals')
  @UseInterceptors(
    PurchaseInvoiceDocumentUploadInterceptor,
    FilesInterceptor('photos', MAX_PHOTOS, {
      limits: { fileSize: PURCHASE_DOCUMENT_MAX_BYTES, files: MAX_PHOTOS },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['new_value', 'reason'],
      properties: {
        new_value: { type: 'number' },
        reason: { type: 'string' },
        photos: { type: 'array', items: binary },
      },
    },
  })
  @ApiOkResponse({ type: TradeInValueStateDto })
  propose(
    @Param('id') id: string,
    @Body() dto: ProposeTradeInValueDto,
    @UploadedFiles() photos: { buffer?: Buffer }[] | undefined,
  ) {
    return this.revaluations.propose(id, dto, photos ?? []);
  }

  @Post('proposals/:revaluationId/signature')
  @UseInterceptors(
    PurchaseInvoiceDocumentUploadInterceptor,
    FileInterceptor('signature', {
      limits: { fileSize: PURCHASE_DOCUMENT_MAX_BYTES, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['signature'],
      properties: { signature: binary },
    },
  })
  @ApiOkResponse({ type: TradeInValueStateDto })
  sign(
    @Param('id') id: string,
    @Param('revaluationId') revaluationId: string,
    @UploadedFile() signature: { buffer?: Buffer } | undefined,
  ) {
    return this.applying.sign(id, revaluationId, signature);
  }

  @Post('take-out')
  @ApiOkResponse({ type: TradeInValueStateDto })
  takeOut(@Param('id') id: string, @Body() dto: TakeOutTradeInDto) {
    return this.applying.takeOut(id, dto.reason);
  }

  @Get('revaluations/:revaluationId/files/:file')
  @ApiProduces('application/octet-stream')
  @ApiOkResponse({ schema: binary })
  async getFile(
    @Param('id') id: string,
    @Param('revaluationId') revaluationId: string,
    @Param('file') file: string,
    @Res() res: Response,
  ) {
    await sendSignedContract(
      res,
      await this.revaluations.download(id, revaluationId, file),
    );
  }

  @Get('statement/pdf')
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: binary })
  async getStatement(@Param('id') id: string) {
    const { pdf, filename } = await this.statements.render(id);
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      disposition: `inline; filename="${filename.replace(/["\r\n]+/g, '_')}"`,
      length: pdf.length,
    });
  }
}
