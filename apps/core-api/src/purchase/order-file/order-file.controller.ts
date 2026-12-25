import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation } from '@nestjs/swagger';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import {
  ConfirmOrderUploadDto,
  DownloadOrderFileDto,
  OrderFilesResponseDto,
  SetOrderTypeDto,
} from '../dto/order-file.dto.js';
import { OrderFileService } from './order-file.service.js';

@Controller('purchase-orders/:id/order-files')
@UseGuards(PermissionGuard)
export class OrderFileController {
  constructor(private readonly orderFiles: OrderFileService) {}

  @Get()
  @ApiOperation({
    summary: 'Order files of a purchase order per supplier setting',
  })
  @ApiOkResponse({ type: OrderFilesResponseDto })
  overview(@Param('id', ResourceIdPipe) id: string) {
    return this.orderFiles.overview(id);
  }

  @Put('order-type')
  @ApiOkResponse({ type: OrderFilesResponseDto })
  setOrderType(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: SetOrderTypeDto,
  ) {
    return this.orderFiles.setOrderType(id, dto.orderType ?? null);
  }

  @Post(':settingId/download')
  @HttpCode(200)
  @ApiOperation({ summary: 'Download one order file; the download is stored' })
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async download(
    @Param('id', ResourceIdPipe) id: string,
    @Param('settingId', ResourceIdPipe) settingId: string,
    @Body() dto: DownloadOrderFileDto,
  ) {
    const file = await this.orderFiles.download(
      id,
      settingId,
      dto.acknowledgeRepeat === true,
    );
    return new StreamableFile(file.content, {
      type: `text/plain; charset=${file.charset}`,
      disposition: `attachment; filename="${file.filename}"`,
      length: file.content.length,
    });
  }

  @Post(':settingId/confirm')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Confirm the upload; the order is sent once all files are',
  })
  @ApiOkResponse({ type: OrderFilesResponseDto })
  confirm(
    @Param('id', ResourceIdPipe) id: string,
    @Param('settingId', ResourceIdPipe) settingId: string,
    @Body() dto: ConfirmOrderUploadDto,
  ) {
    return this.orderFiles.confirm(
      id,
      settingId,
      dto.portalOrderNumber?.trim() ?? null,
    );
  }
}
