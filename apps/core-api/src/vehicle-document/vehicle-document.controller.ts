import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  StreamableFile,
  UploadedFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiNoContentResponse,
  ApiOkResponse,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import type { VehicleDocumentUpload } from './vehicle-document-file.js';
import {
  SetVehicleDocumentCategoryDto,
  UploadVehicleDocumentDto,
  VehicleDocumentDto,
  WorkshopOrderDocumentsDto,
} from './vehicle-document.dto.js';
import {
  documentStream,
  UploadDocumentEndpoint,
} from './vehicle-document.http.js';
import { VehicleFileService } from './vehicle-file.service.js';

/** AUT-3649: the vehicle file's view of the shared store. Internal; no customer document shows these files. */
@ApiTags('Vehicles')
@UseGuards(PermissionGuard)
@Controller('vehicles/:vehicleId')
export class VehicleDocumentController {
  constructor(private readonly files: VehicleFileService) {}

  @Get('documents')
  @ApiOkResponse({ type: WorkshopOrderDocumentsDto })
  list(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
  ): Promise<WorkshopOrderDocumentsDto> {
    return this.files.list(vehicleId);
  }

  @UploadDocumentEndpoint()
  upload(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Body() dto: UploadVehicleDocumentDto,
    @UploadedFile() file?: VehicleDocumentUpload,
  ): Promise<VehicleDocumentDto> {
    return this.files.upload(vehicleId, file, dto.category);
  }

  @Patch('documents/:documentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async setCategory(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Param('documentId', ResourceIdPipe) documentId: string,
    @Body() dto: SetVehicleDocumentCategoryDto,
  ): Promise<void> {
    await this.files.setCategory(vehicleId, documentId, dto.category);
  }

  @Delete('documents/:documentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async remove(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Param('documentId', ResourceIdPipe) documentId: string,
  ): Promise<void> {
    await this.files.remove(vehicleId, documentId);
  }

  @Post('documents/:documentId/restore')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async restore(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Param('documentId', ResourceIdPipe) documentId: string,
  ): Promise<void> {
    await this.files.restore(vehicleId, documentId);
  }

  @Get('documents/:documentId/content')
  @Header('Cache-Control', 'no-store')
  @ApiProduces('application/pdf', 'image/jpeg')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async content(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Param('documentId', ResourceIdPipe) documentId: string,
  ): Promise<StreamableFile> {
    return documentStream(await this.files.content(vehicleId, documentId));
  }

  @Get('workshop-photos/:mediaId/content')
  @Header('Cache-Control', 'no-store')
  @ApiProduces('image/jpeg')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async photoContent(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Param('mediaId', ResourceIdPipe) mediaId: string,
  ): Promise<StreamableFile> {
    const file = await this.files.photoContent(vehicleId, mediaId);
    return new StreamableFile(file.bytes, { type: file.mimeType });
  }
}
