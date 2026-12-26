import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  StreamableFile,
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
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PURCHASE_DOCUMENT_MAX_BYTES } from '../purchase/purchase-invoice-document.helpers.js';
import {
  RecordWorkshopPayerApprovalDto,
  WorkshopPayerApprovalResponseDto,
} from './dto/record-workshop-payer-approval.dto.js';
import {
  WorkshopPayerApprovalService,
  type PayerApprovalUpload,
} from './workshop-payer-approval.service.js';

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop')
export class WorkshopPayerApprovalController {
  constructor(private readonly approvals: WorkshopPayerApprovalService) {}

  /** AUT-4588: records or corrects the payer's approval, with an optional PDF. */
  @Post('orders/:id/payer-approval')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: PURCHASE_DOCUMENT_MAX_BYTES },
    }),
  )
  @ApiOperation({ operationId: 'WorkshopController_recordPayerApproval' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['date', 'name'],
      properties: {
        number: { type: 'string' },
        limit_amount: { type: 'string', example: '500.00' },
        date: { type: 'string', format: 'date' },
        name: { type: 'string' },
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @ApiOkResponse({ type: WorkshopPayerApprovalResponseDto })
  record(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: RecordWorkshopPayerApprovalDto,
    @UploadedFile() file?: PayerApprovalUpload,
  ): Promise<WorkshopPayerApprovalResponseDto> {
    return this.approvals.record(id, dto, file);
  }

  @Get('orders/:id/payer-approval/document')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ operationId: 'WorkshopController_payerApprovalDocument' })
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async document(
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<StreamableFile> {
    const document = await this.approvals.document(id);
    return new StreamableFile(document.stream, {
      type: 'application/pdf',
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(document.filename)}`,
    });
  }
}
