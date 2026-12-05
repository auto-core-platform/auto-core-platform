import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UploadedFile,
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
import type { Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { CHECK_IN_SIGNATURE_MAX_BYTES } from '../../workshop/workshop-check-in-signature-limits.js';
import { MechanicAccessible } from '../../common/decorators/mechanic-accessible.decorator.js';
import {
  TyreReceiptResponseDto,
  TyreReceiptSignatureDto,
  TyreReceiptSignatureResponseDto,
} from './tyre-receipt.dto.js';
import { TyreReceiptService } from './tyre-receipt.service.js';

@ApiTags('tyre-sets')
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
    @Param('id', ParseUUIDPipe) id: string,
    @Param('eventId', ParseUUIDPipe) eventId: string,
  ) {
    return this.receipts.requestGeneration(id, eventId, {
      targetBaseUrl: process.env.CLOUD_TASKS_TARGET_BASE_URL ?? '',
    });
  }

  @Get()
  @MechanicAccessible()
  @ApiOperation({ summary: 'Download the frozen Einlagerungsschein PDF' })
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async download(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('eventId', ParseUUIDPipe) eventId: string,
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
    @Param('id', ParseUUIDPipe) id: string,
    @Param('eventId', ParseUUIDPipe) eventId: string,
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
