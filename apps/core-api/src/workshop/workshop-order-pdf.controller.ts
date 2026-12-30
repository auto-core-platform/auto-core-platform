import {
  Controller,
  Get,
  Logger,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { ApiCreatedResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { PdfWorker } from '../common/pdf/index.js';
import { WorkshopPdfGenerationResponseDto } from './dto/index.js';
import * as pdf from './workshop-pdf.service.js';
import {
  enqueueWorkshopPdfGeneration,
  serveWorkshopPdfDownload,
} from './workshop-controller.http-helpers.js';
import { ApiWorkshopOrderPdfDownload } from './workshop-orders.openapi-decorators.js';

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop')
export class WorkshopOrderPdfController {
  private readonly logger = new Logger(WorkshopOrderPdfController.name);

  constructor(private readonly pdfService: pdf.WorkshopPdfService) {}

  private logAction(action: string) {
    this.logger.debug(action);
  }

  @Post('orders/:id/pdf')
  @ApiOperation({ operationId: 'WorkshopController_generatePdf' })
  @ApiCreatedResponse({
    description: 'Workshop PDF generation status.',
    type: WorkshopPdfGenerationResponseDto,
  })
  async generatePdf(@Param('id', ResourceIdPipe) id: string) {
    this.logAction('generatePdf');
    return enqueueWorkshopPdfGeneration(this.pdfService, id);
  }

  @Post('orders/:id/pdf/worker')
  @PdfWorker('workshop-order')
  async generatePdfWorker(@Param('id', ResourceIdPipe) id: string) {
    this.logAction('generatePdfWorker');
    await this.pdfService.generateNow(id);
  }

  @Get('orders/:id/pdf')
  @ApiOperation({ operationId: 'WorkshopController_getPdf' })
  @ApiWorkshopOrderPdfDownload()
  async getPdf(@Param('id', ResourceIdPipe) id: string, @Res() res: Response) {
    this.logAction('getPdf');
    await serveWorkshopPdfDownload(this.pdfService, id, res);
  }
}
