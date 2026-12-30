import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
  UseGuards,
} from '@nestjs/common';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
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
import { CHECK_IN_SIGNATURE_MAX_BYTES } from '../../workshop/workshop-check-in-signature-limits.js';
import {
  TyreReceiptResponseDto,
  TyreReceiptSignatureDto,
  TyreReceiptSignatureResponseDto,
} from './tyre-receipt.dto.js';
import { TyreReceiptService } from './tyre-receipt.service.js';

@ApiTags('tyre-sets')
@UseGuards(PermissionGuard)
@Controller('tyre-sets/:id/events/:eventId/receipt')
export class TyreReceiptController {
  constructor(private readonly receipts: TyreReceiptService) {}

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Generate the frozen Einlagerungsschein PDF (idempotent)',
  })
  @ApiOkResponse({ type: TyreReceiptResponseDto })
  generate(
    @Param('id', ResourceIdPipe) id: string,
    @Param('eventId', ResourceIdPipe) eventId: string,
  ) {
    return this.receipts.requestGeneration(id, eventId, {
      targetBaseUrl: process.env.CLOUD_TASKS_TARGET_BASE_URL ?? '',
    });
  }

  @Get()
  @ApiOperation({ summary: 'Download the frozen Einlagerungsschein PDF' })
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async download(
    @Param('id', ResourceIdPipe) id: string,
    @Param('eventId', ResourceIdPipe) eventId: string,
    @Res() res: Response,
  ) {
    const { stream, filename, contentLength } = await this.receipts.download(
      id,
      eventId,
    );
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${filename}"`,
    });
    if (contentLength != null) {
      res.set('Content-Length', contentLength.toString());
    }
    await pipeline(stream, res);
  }

  @Post('signature')
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('signature', {
      limits: { fileSize: CHECK_IN_SIGNATURE_MAX_BYTES },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['signerName', 'signature'],
      properties: {
        signerName: { type: 'string', maxLength: 200 },
        signature: {
          type: 'string',
          format: 'binary',
          description: 'PNG image of the signature (no stroke data)',
        },
      },
    },
  })
  @ApiOperation({
    summary:
      'Attach the optional customer signature (before the receipt is generated)',
  })
  @ApiOkResponse({ type: TyreReceiptSignatureResponseDto })
  addSignature(
    @Param('id', ResourceIdPipe) id: string,
    @Param('eventId', ResourceIdPipe) eventId: string,
    @Body() dto: TyreReceiptSignatureDto,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return this.receipts.addSignature(
      id,
      eventId,
      dto.signerName,
      file?.buffer,
    );
  }
}
