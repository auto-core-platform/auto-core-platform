import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ResourceIdPipe } from '../../../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../../../permissions/permission.guard.js';
import { DunningEnabledGuard } from '../../dunning-enabled.guard.js';
import { DunningNoticePdfDto } from './dunning-notice-pdf.dto.js';
import { DunningNoticePdfService } from './dunning-notice-pdf.service.js';

@ApiTags('finance-dunning')
@Controller('finance/dunning/notices/:id/pdf')
@UseGuards(DunningEnabledGuard, PermissionGuard)
export class DunningNoticePdfController {
  constructor(private readonly pdfs: DunningNoticePdfService) {}

  /** Generates the letter once and archives it (idempotent). */
  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: DunningNoticePdfDto })
  generate(
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<DunningNoticePdfDto> {
    return this.pdfs.requestGeneration(id, {
      targetBaseUrl: process.env.CLOUD_TASKS_TARGET_BASE_URL ?? '',
    });
  }

  @Get()
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async download(
    @Param('id', ResourceIdPipe) id: string,
    @Res() res: Response,
  ): Promise<void> {
    const { body, filename } = await this.pdfs.download(id);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${filename}"`,
      'Content-Length': body.length.toString(),
    });
    res.end(body);
  }
}
