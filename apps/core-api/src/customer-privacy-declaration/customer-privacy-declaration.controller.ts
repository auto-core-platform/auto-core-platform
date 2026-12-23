import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  CreatePrivacyDeclarationSignatureRequestDto,
  PrivacyDeclarationRequestDto,
  PrivacyDeclarationsResponseDto,
  RecordPaperDeclarationDto,
} from './customer-privacy-declaration.dto.js';
import { EstimateSignatureOptionsDto } from '../workshop/dto/estimate-signature-options.dto.js';
import { CustomerPrivacyDeclarationOptionsService } from './customer-privacy-declaration-options.service.js';
import { CustomerPrivacyDeclarationService } from './customer-privacy-declaration.service.js';
import { MAX_PAPER_DOCUMENT_BYTES } from './customer-privacy-paper.helpers.js';
import {
  CustomerPrivacyPaperService,
  type PaperUpload,
} from './customer-privacy-paper.service.js';

/** Privacy declarations of a customer (ADR-0049 §8.1). Session auth; the permission is per route. */
@ApiTags('customers')
@Controller('customers/:id/privacy-declarations')
@UseGuards(PermissionGuard)
export class CustomerPrivacyDeclarationController {
  constructor(
    private readonly service: CustomerPrivacyDeclarationService,
    private readonly optionsService: CustomerPrivacyDeclarationOptionsService,
    private readonly paper: CustomerPrivacyPaperService,
  ) {}

  @Post('signature-requests')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'A repeated call with the same key returns the first request.',
  })
  @ApiCreatedResponse({ type: PrivacyDeclarationRequestDto })
  @ApiNotFoundResponse({ description: 'Customer or controller not found.' })
  @ApiConflictResponse({
    description:
      'No published template for the customer type, or autosign is not set up.',
  })
  create(
    @Param('id', ResourceIdPipe) customerId: string,
    @Body() body: CreatePrivacyDeclarationSignatureRequestDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<PrivacyDeclarationRequestDto> {
    return this.service.createSignatureRequest(
      customerId,
      body,
      idempotencyKey?.trim() || undefined,
    );
  }

  @Get()
  @ApiQuery({ name: 'controller_legal_entity_id', required: false })
  @ApiOkResponse({ type: PrivacyDeclarationsResponseDto })
  @ApiNotFoundResponse({ description: 'Customer not found.' })
  list(
    @Param('id', ResourceIdPipe) customerId: string,
    @Query('controller_legal_entity_id') controllerLegalEntityId?: string,
  ): Promise<PrivacyDeclarationsResponseDto> {
    return this.service.getDeclarations(customerId, controllerLegalEntityId);
  }

  /** Tablets, default tablet and customer email for the signing choices of one controller (AUT-2736). */
  @Get('signature-options')
  @ApiQuery({ name: 'controller_legal_entity_id', required: false })
  @ApiOkResponse({ type: EstimateSignatureOptionsDto })
  @ApiNotFoundResponse({ description: 'Customer not found.' })
  options(
    @Param('id', ResourceIdPipe) customerId: string,
    @Query('controller_legal_entity_id') controllerLegalEntityId?: string,
  ): Promise<EstimateSignatureOptionsDto> {
    return this.optionsService.options(customerId, controllerLegalEntityId);
  }

  /** A declaration signed on paper (AUT-2833); needs no autosign connection. */
  @Post('paper')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_PAPER_DOCUMENT_BYTES } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: [
        'file',
        'controllerLegalEntityId',
        'templateVersionId',
        'signedOn',
      ],
      properties: {
        file: { type: 'string', format: 'binary' },
        controllerLegalEntityId: { type: 'string', format: 'uuid' },
        templateVersionId: { type: 'string', format: 'uuid' },
        signedOn: { type: 'string', format: 'date' },
        granted: { type: 'array', items: { type: 'string' } },
      },
    },
  })
  @ApiCreatedResponse({ type: PrivacyDeclarationsResponseDto })
  @ApiNotFoundResponse({ description: 'Customer or controller not found.' })
  @ApiConflictResponse({
    description: 'No such published version, or the paper is already recorded.',
  })
  recordPaper(
    @Param('id', ResourceIdPipe) customerId: string,
    @Body() dto: RecordPaperDeclarationDto,
    @UploadedFile() file?: PaperUpload,
  ): Promise<PrivacyDeclarationsResponseDto> {
    return this.paper.record(customerId, dto, file);
  }

  /** The published declaration as a PDF to print. */
  @Get('template-pdf')
  @ApiProduces('application/pdf')
  @ApiQuery({ name: 'controller_legal_entity_id', required: false })
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async templatePdf(
    @Param('id', ResourceIdPipe) customerId: string,
    @Query('controller_legal_entity_id') controllerLegalEntityId?: string,
  ): Promise<StreamableFile> {
    const pdf = await this.paper.templatePdf(
      customerId,
      controllerLegalEntityId,
    );
    return new StreamableFile(pdf.bytes, {
      type: 'application/pdf',
      disposition: `inline; filename="${pdf.filename}"`,
    });
  }

  /** The stored scan or photo of a paper signature. */
  @Get('receipts/:receiptId/document')
  @ApiProduces('application/pdf', 'image/jpeg', 'image/png')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  @ApiNotFoundResponse({ description: 'No paper declaration with this id.' })
  async paperDocument(
    @Param('id', ResourceIdPipe) customerId: string,
    @Param('receiptId', ResourceIdPipe) receiptId: string,
  ): Promise<StreamableFile> {
    const document = await this.paper.paperDocument(customerId, receiptId);
    return new StreamableFile(document.stream, {
      type: document.contentType,
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(document.filename)}`,
    });
  }
}
