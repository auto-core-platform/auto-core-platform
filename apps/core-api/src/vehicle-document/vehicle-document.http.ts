import {
  applyDecorators,
  HttpCode,
  HttpStatus,
  Post,
  StreamableFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { VEHICLE_DOCUMENT_MAX_BYTES } from './vehicle-document-file.js';
import { VehicleDocumentUploadInterceptor } from './vehicle-document-upload.interceptor.js';
import { VehicleDocumentDto } from './vehicle-document.dto.js';

/** `POST documents` with one multipart file and an optional kind. */
export function UploadDocumentEndpoint(operationId?: string) {
  return applyDecorators(
    Post('documents'),
    HttpCode(HttpStatus.CREATED),
    UseInterceptors(
      VehicleDocumentUploadInterceptor,
      FileInterceptor('file', {
        limits: { fileSize: VEHICLE_DOCUMENT_MAX_BYTES },
      }),
    ),
    ApiOperation(operationId ? { operationId } : {}),
    ApiConsumes('multipart/form-data'),
    ApiBody({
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
    }),
    ApiCreatedResponse({ type: VehicleDocumentDto }),
  );
}

export function documentStream(file: {
  bytes: Buffer;
  mimeType: string;
  fileName: string;
}): StreamableFile {
  return new StreamableFile(file.bytes, {
    type: file.mimeType,
    disposition: `inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
  });
}
