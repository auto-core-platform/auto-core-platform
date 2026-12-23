import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
  UseGuards,
} from '@nestjs/common';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import {
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { VehicleMediaService } from './vehicle-media.service.js';
import {
  ReorderVehicleMediaDto,
  VehicleMediaDto,
} from './dto/vehicle-media.dto.js';
import { VEHICLE_MEDIA_MAX_UPLOAD_BYTES } from './vehicle-media-upload.rules.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';

@ApiTags('vehicle-stock')
@UseGuards(PermissionGuard)
@Controller('vehicle-stock/:vehicleId/photos')
export class VehicleMediaController {
  constructor(private readonly photos: VehicleMediaService) {}

  @Get()
  @ApiOperation({ summary: 'List vehicle stock photos in display order' })
  @ApiOkResponse({ type: [VehicleMediaDto] })
  list(@Param('vehicleId', ResourceIdPipe) vehicleId: string) {
    return this.photos.list(vehicleId);
  }

  @Get(':photoId/content')
  @ApiOperation({ summary: 'Read the image bytes of a vehicle stock photo' })
  @ApiQuery({ name: 'variant', required: false, enum: ['thumbnail'] })
  @ApiProduces('image/jpeg')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  @Header('Cache-Control', 'private, max-age=3600')
  async content(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Param('photoId', ResourceIdPipe) photoId: string,
    @Query('variant') variant?: string,
  ) {
    const photo = await this.photos.readContent(
      vehicleId,
      photoId,
      variant === 'thumbnail' ? 'thumbnail' : 'processed',
    );
    return new StreamableFile(photo.bytes, { type: photo.contentType });
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: VEHICLE_MEDIA_MAX_UPLOAD_BYTES },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Upload a vehicle stock photo (processed variants)',
  })
  @ApiCreatedResponse({ type: VehicleMediaDto })
  upload(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return this.photos.upload(vehicleId, file);
  }

  @Put('reorder')
  @ApiOperation({ summary: 'Reorder all photos for a vehicle' })
  @ApiOkResponse({ type: [VehicleMediaDto] })
  reorder(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Body() dto: ReorderVehicleMediaDto,
  ) {
    return this.photos.reorder(vehicleId, dto.mediaIds);
  }

  @Post(':photoId/set-cover')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Set the cover photo for a vehicle' })
  @ApiOkResponse({ type: VehicleMediaDto })
  setCover(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Param('photoId', ResourceIdPipe) photoId: string,
  ) {
    return this.photos.setCover(vehicleId, photoId);
  }

  @Delete(':photoId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a vehicle stock photo' })
  @ApiNoContentResponse()
  async remove(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Param('photoId', ResourceIdPipe) photoId: string,
  ) {
    await this.photos.remove(vehicleId, photoId);
  }
}
