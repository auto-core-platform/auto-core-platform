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
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { WorkshopCheckInProtocolEmailResponseDto } from './dto/workshop-check-in-protocol.dto.js';
import { WorkshopCheckInProtocolService } from './workshop-check-in-protocol.service.js';

/** The customer copy of the signed Annahme (AUT-3907). */
@ApiTags('Workshop')
@Controller('workshop/orders/:orderId/check-in/protocol')
@UseGuards(PermissionGuard)
export class WorkshopCheckInProtocolController {
  constructor(private readonly protocol: WorkshopCheckInProtocolService) {}

  @Get('pdf')
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async getPdf(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Res() res: Response,
  ): Promise<void> {
    const { filename, pdf } = await this.protocol.renderPdf(orderId);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${filename}"`,
      'Content-Length': String(pdf.length),
    });
    res.send(pdf);
  }

  @Post('email')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: WorkshopCheckInProtocolEmailResponseDto })
  sendByEmail(
    @Param('orderId', ResourceIdPipe) orderId: string,
  ): Promise<WorkshopCheckInProtocolEmailResponseDto> {
    return this.protocol.sendByEmail(orderId);
  }
}
