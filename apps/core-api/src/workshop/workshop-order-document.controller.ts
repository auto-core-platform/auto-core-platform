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
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  VEHICLE_DOCUMENT_MAX_BYTES,
  type VehicleDocumentUpload,
} from '../vehicle-document/vehicle-document-file.js';
import {
  SetVehicleDocumentCategoryDto,
  UploadVehicleDocumentDto,
  VehicleDocumentDto,
  WorkshopOrderDocumentsDto,
} from '../vehicle-document/vehicle-document.dto.js';
import { VehicleDocumentUploadInterceptor } from '../vehicle-document/vehicle-document-upload.interceptor.js';
import { WorkshopOrderDocumentService } from './workshop-order-document.service.js';

/** AUT-4038: the files of a workshop order. They are internal and never go onto customer documents. */
@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop/orders/:id')
export class WorkshopOrderDocumentController {
  constructor(private readonly documents: WorkshopOrderDocumentService) {}

  @Get('documents')
  @ApiOperation({ operationId: 'WorkshopController_listDocuments' })
  @ApiOkResponse({ type: WorkshopOrderDocumentsDto })
  list(
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<WorkshopOrderDocumentsDto> {
    return this.documents.list(id);
  }

  @Post('documents')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(
    VehicleDocumentUploadInterceptor,
    FileInterceptor('file', {
      limits: { fileSize: VEHICLE_DOCUMENT_MAX_BYTES },
    }),
  )
  @ApiOperation({ operationId: 'WorkshopController_uploadDocument' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary' },
        category: {
          type: 'string',
          enum: ['REPORT', 'INSURANCE', 'PHOTO', 'OTHER'],
        },
      },
    },
  })
  @ApiCreatedResponse({ type: VehicleDocumentDto })
  upload(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: UploadVehicleDocumentDto,
    @UploadedFile() file?: VehicleDocumentUpload,
  ): Promise<VehicleDocumentDto> {
    return this.documents.upload(id, file, dto.category);
  }

  @Patch('documents/:documentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ operationId: 'WorkshopController_setDocumentCategory' })
  @ApiNoContentResponse()
  async setCategory(
    @Param('id', ResourceIdPipe) id: string,
    @Param('documentId', ResourceIdPipe) documentId: string,
    @Body() dto: SetVehicleDocumentCategoryDto,
  ): Promise<void> {
    await this.documents.setCategory(id, documentId, dto.category);
  }

  @Delete('documents/:documentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ operationId: 'WorkshopController_deleteDocument' })
  @ApiNoContentResponse()
  async remove(
    @Param('id', ResourceIdPipe) id: string,
    @Param('documentId', ResourceIdPipe) documentId: string,
  ): Promise<void> {
    await this.documents.remove(id, documentId);
  }

  @Post('documents/:documentId/restore')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ operationId: 'WorkshopController_restoreDocument' })
  @ApiNoContentResponse()
  async restore(
    @Param('id', ResourceIdPipe) id: string,
    @Param('documentId', ResourceIdPipe) documentId: string,
  ): Promise<void> {
    await this.documents.restore(id, documentId);
  }

  @Get('documents/:documentId/content')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ operationId: 'WorkshopController_documentContent' })
  @ApiProduces('application/pdf', 'image/jpeg')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async content(
    @Param('id', ResourceIdPipe) id: string,
    @Param('documentId', ResourceIdPipe) documentId: string,
  ): Promise<StreamableFile> {
    const file = await this.documents.content(id, documentId);
    return new StreamableFile(file.bytes, {
      type: file.mimeType,
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    });
  }

  @Get('photos/:mediaId/content')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ operationId: 'WorkshopController_orderPhotoContent' })
  @ApiProduces('image/jpeg')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async photoContent(
    @Param('id', ResourceIdPipe) id: string,
    @Param('mediaId', ResourceIdPipe) mediaId: string,
  ): Promise<StreamableFile> {
    const file = await this.documents.photoContent(id, mediaId);
    return new StreamableFile(file.bytes, { type: file.mimeType });
  }
}
