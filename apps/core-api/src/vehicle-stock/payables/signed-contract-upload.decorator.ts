import { applyDecorators, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes } from '@nestjs/swagger';
import { PurchaseInvoiceDocumentUploadInterceptor } from '../../purchase/purchase-invoice-document-upload.interceptor.js';
import { PURCHASE_DOCUMENT_MAX_BYTES } from '../../purchase/purchase-invoice-document.helpers.js';

/** Multipart upload of a signed purchase contract in the field `file`. */
export function SignedContractUpload() {
  return applyDecorators(
    UseInterceptors(
      PurchaseInvoiceDocumentUploadInterceptor,
      FileInterceptor('file', {
        limits: { fileSize: PURCHASE_DOCUMENT_MAX_BYTES, files: 1 },
      }),
    ),
    ApiConsumes('multipart/form-data'),
    ApiBody({
      schema: {
        type: 'object',
        required: ['file'],
        properties: {
          file: {
            type: 'string',
            format: 'binary',
            description: 'PDF, JPG or PNG, at most 10 MB',
          },
        },
      },
    }),
  );
}
