import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
  UseGuards,
} from '@nestjs/common';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { MechanicAccessible } from '../common/decorators/mechanic-accessible.decorator.js';
import { MAX_IMAGE_BYTES } from '../mechanic/dto/media.dto.js';
import {
  CreateTyreMeasurementDto,
  OrderTyreMediaItemDto,
  OrderTyreMediaListDto,
  TyreMeasurementListResponseDto,
  TyreMeasurementQueryDto,
  TyreMeasurementResponseDto,
  UploadOrderTyreMediaBodyDto,
} from './tyre-measurement.dto.js';
import { TyreMeasurementMediaService } from './tyre-measurement-media.service.js';
import { TyreMeasurementService } from './tyre-measurement.service.js';
import { TyreStorageMediaService } from './tyre-storage-media.service.js';

@ApiTags('tyre-measurements')
@UseGuards(PermissionGuard)
@Controller()
export class TyreMeasurementController {
  constructor(
    private readonly measurements: TyreMeasurementService,
    private readonly media: TyreMeasurementMediaService,
    private readonly storageMedia: TyreStorageMediaService,
  ) {}

  @MechanicAccessible()
  @Post('workshop-orders/:id/tyre-measurements')
  @ApiCreatedResponse({ type: TyreMeasurementResponseDto })
  createForOrder(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: CreateTyreMeasurementDto,
  ) {
    return this.measurements.create({ kind: 'order', id }, dto);
  }

  @MechanicAccessible()
  @Get('workshop-orders/:id/tyre-measurements/media')
  @ApiOkResponse({ type: OrderTyreMediaListDto })
  listOrderMedia(@Param('id', ResourceIdPipe) id: string) {
    return this.media.listForOrder(id);
  }

  @MechanicAccessible()
  @Post('workshop-orders/:id/tyre-measurements/media')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_IMAGE_BYTES } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: UploadOrderTyreMediaBodyDto })
  @ApiCreatedResponse({ type: OrderTyreMediaItemDto })
  @ApiOkResponse({ type: OrderTyreMediaItemDto })
  async uploadOrderMedia(
    @Param('id', ResourceIdPipe) id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body('client_upload_id') clientUploadId: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<OrderTyreMediaItemDto> {
    const result = await this.media.uploadForOrder(id, {
      file,
      clientUploadId,
    });
    res.status(result.created ? HttpStatus.CREATED : HttpStatus.OK);
    return result.item;
  }

  @Post('tyre-storage/tyre-measurements/media')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_IMAGE_BYTES } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: UploadOrderTyreMediaBodyDto })
  @ApiCreatedResponse({ type: OrderTyreMediaItemDto })
  @ApiOkResponse({ type: OrderTyreMediaItemDto })
  async uploadStorageMedia(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body('client_upload_id') clientUploadId: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<OrderTyreMediaItemDto> {
    const result = await this.storageMedia.upload({ file, clientUploadId });
    res.status(result.created ? HttpStatus.CREATED : HttpStatus.OK);
    return result.item;
  }

  @MechanicAccessible()
  @Get('tyre-sets/:id/tyre-measurements/media')
  @ApiOkResponse({ type: OrderTyreMediaListDto })
  listSetMedia(@Param('id', ResourceIdPipe) id: string) {
    return this.storageMedia.listForSet(id);
  }

  @MechanicAccessible()
  @Post('workshop-check-ins/:id/tyre-measurements')
  @ApiCreatedResponse({ type: TyreMeasurementResponseDto })
  createForCheckIn(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: CreateTyreMeasurementDto,
  ) {
    return this.measurements.create({ kind: 'checkIn', id }, dto);
  }

  @MechanicAccessible()
  @Get('workshop-orders/:id/tyre-measurements')
  @ApiOkResponse({ type: TyreMeasurementListResponseDto })
  listForOrder(
    @Param('id', ResourceIdPipe) id: string,
    @Query() query: TyreMeasurementQueryDto,
  ) {
    return this.measurements.list({ kind: 'order', id }, query);
  }

  @MechanicAccessible()
  @Get('workshop-check-ins/:id/tyre-measurements')
  @ApiOkResponse({ type: TyreMeasurementListResponseDto })
  listForCheckIn(
    @Param('id', ResourceIdPipe) id: string,
    @Query() query: TyreMeasurementQueryDto,
  ) {
    return this.measurements.list({ kind: 'checkIn', id }, query);
  }

  @MechanicAccessible()
  @Get('tyre-set-events/:id/tyre-measurements')
  @ApiOkResponse({ type: TyreMeasurementListResponseDto })
  listForEvent(
    @Param('id', ResourceIdPipe) id: string,
    @Query() query: TyreMeasurementQueryDto,
  ) {
    return this.measurements.list({ kind: 'event', id }, query);
  }

  @MechanicAccessible()
  @Get('tyre-measurements/:id')
  @ApiOkResponse({ type: TyreMeasurementResponseDto })
  findOne(@Param('id', ResourceIdPipe) id: string) {
    return this.measurements.findOne(id);
  }
}
