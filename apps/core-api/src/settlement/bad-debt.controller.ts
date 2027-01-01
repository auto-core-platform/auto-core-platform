import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  Header,
  StreamableFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  VEHICLE_DOCUMENT_MAX_BYTES,
  type VehicleDocumentUpload,
} from '../vehicle-document/vehicle-document-file.js';
import { VehicleDocumentUploadInterceptor } from '../vehicle-document/vehicle-document-upload.interceptor.js';
import { BadDebtService } from './bad-debt.service.js';
import {
  BadDebtPreviewDto,
  BadDebtPreviewQueryDto,
  RecordBadDebtDto,
  ReverseBadDebtDto,
} from './dto/bad-debt.dto.js';
import { SettlementResponseDto } from './dto/settlement-response.dto.js';

@Controller('invoices')
@UseGuards(PermissionGuard)
export class BadDebtController {
  constructor(private readonly badDebts: BadDebtService) {}

  @Get(':id/bad-debts/preview')
  @ApiOperation({
    summary:
      'What can be written off and its VAT correction (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiOkResponse({ type: BadDebtPreviewDto })
  preview(@Param('id') id: string, @Query() query: BadDebtPreviewQueryDto) {
    return this.badDebts.preview(id, query);
  }

  @Post(':id/bad-debts')
  @ApiOperation({
    summary:
      'Write off an uncollectable receivable with evidence (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: [
        'file',
        'requestId',
        'reason',
        'uncollectibleOn',
        'amount',
      ],
      properties: {
        file: { type: 'string', format: 'binary' },
        requestId: { type: 'string', format: 'uuid' },
        reason: { type: 'string' },
        uncollectibleOn: { type: 'string', format: 'date' },
        amount: { type: 'string' },
        feeAmount: { type: 'string' },
      },
    },
  })
  @ApiOkResponse({ type: SettlementResponseDto })
  @UseInterceptors(
    VehicleDocumentUploadInterceptor,
    FileInterceptor('file', {
      limits: { fileSize: VEHICLE_DOCUMENT_MAX_BYTES },
    }),
  )
  record(
    @Param('id') id: string,
    @Body() dto: RecordBadDebtDto,
    @UploadedFile() file: VehicleDocumentUpload,
  ) {
    return this.badDebts.record(id, dto, file);
  }

  @Post(':id/bad-debts/:writeOffId/reverse')
  @ApiOperation({
    summary: 'Take a write-off back with a counter entry',
  })
  @ApiOkResponse({ type: SettlementResponseDto })
  reverse(
    @Param('id') id: string,
    @Param('writeOffId') writeOffId: string,
    @Body() dto: ReverseBadDebtDto,
  ) {
    return this.badDebts.reverse(id, writeOffId, dto);
  }

  @Get(':id/bad-debts/:writeOffId/evidence')
  @ApiOperation({ summary: 'The proof stored with a write-off' })
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  evidence(
    @Param('id') id: string,
    @Param('writeOffId') writeOffId: string,
  ): Promise<StreamableFile> {
    return this.badDebts.evidence(id, writeOffId);
  }
}
