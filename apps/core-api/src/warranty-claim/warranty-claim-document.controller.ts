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
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { Readable } from 'node:stream';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  VEHICLE_DOCUMENT_MAX_BYTES,
  type VehicleDocumentUpload,
} from '../vehicle-document/vehicle-document-file.js';
import { VehicleDocumentUploadInterceptor } from '../vehicle-document/vehicle-document-upload.interceptor.js';
import { documentStream } from '../vehicle-document/vehicle-document.http.js';
import {
  AttachWarrantyClaimPhotoDto,
  WarrantyClaimDocumentDto,
  WarrantyClaimDocumentListDto,
} from './dto/warranty-claim-document.dto.js';
import { WarrantyClaimDocumentService } from './warranty-claim-document.service.js';

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop/orders/:orderId/warranty-claims/:claimId/documents')
export class WarrantyClaimDocumentController {
  constructor(private readonly documents: WarrantyClaimDocumentService) {}

  @Get()
  @ApiOkResponse({ type: WarrantyClaimDocumentListDto })
  list(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Param('claimId', ResourceIdPipe) claimId: string,
  ) {
    return this.documents.list(orderId, claimId);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(
    VehicleDocumentUploadInterceptor,
    FileInterceptor('file', {
      limits: { fileSize: VEHICLE_DOCUMENT_MAX_BYTES },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiCreatedResponse({ type: WarrantyClaimDocumentDto })
  upload(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Param('claimId', ResourceIdPipe) claimId: string,
    @UploadedFile() file: VehicleDocumentUpload,
  ) {
    return this.documents.upload(orderId, claimId, file);
  }

  @Post('photos')
  @ApiCreatedResponse({ type: WarrantyClaimDocumentDto })
  attachPhoto(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Param('claimId', ResourceIdPipe) claimId: string,
    @Body() dto: AttachWarrantyClaimPhotoDto,
  ) {
    return this.documents.attachPhoto(orderId, claimId, dto.mediaId);
  }

  @Get('archive')
  @Header('Cache-Control', 'no-store')
  @ApiProduces('application/zip')
  @ApiOkResponse({
    description: 'All files of the claim as one ZIP',
    schema: { type: 'string', format: 'binary' },
  })
  async downloadArchive(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Param('claimId', ResourceIdPipe) claimId: string,
  ) {
    const zip = await this.documents.archive(orderId, claimId);
    // A stream without a length is sent in chunks; Cloud Run caps a sized HTTP/1 response at 32 MB.
    return new StreamableFile(Readable.from([zip]), {
      type: 'application/zip',
      disposition: 'attachment; filename="unterlagen.zip"',
    });
  }

  @Get(':documentId/content')
  @Header('Cache-Control', 'no-store')
  @ApiProduces('application/pdf', 'image/jpeg')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async content(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Param('claimId', ResourceIdPipe) claimId: string,
    @Param('documentId', ResourceIdPipe) documentId: string,
  ) {
    return documentStream(
      await this.documents.content(orderId, claimId, documentId),
    );
  }

  @Delete(':documentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  remove(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Param('claimId', ResourceIdPipe) claimId: string,
    @Param('documentId', ResourceIdPipe) documentId: string,
  ): Promise<void> {
    return this.documents.remove(orderId, claimId, documentId);
  }
}
