import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { MAX_PRIVACY_PDF_BYTES } from './privacy-declaration-pdf-inspector.js';
import {
  PrivacyTemplateListResponseDto,
  PrivacyTemplateVersionDto,
  UpdatePrivacyTemplateVersionDto,
  UploadPrivacyTemplateVersionDto,
} from './privacy-declaration-template.dto.js';
import { PrivacyDeclarationTemplateService } from './privacy-declaration-template.service.js';

/**
 * Settings → autosign → Datenschutzerklärung (ADR-0049 §6.1). OWNER and ADMIN with customer.consent.record.
 * A published version is immutable: PATCH answers 409 for it.
 */
@ApiTags('settings')
@Controller('settings/privacy-declaration-templates')
@UseGuards(PermissionGuard)
export class PrivacyDeclarationTemplateController {
  constructor(private readonly templates: PrivacyDeclarationTemplateService) {}

  @Get()
  @ApiOkResponse({ type: PrivacyTemplateListResponseDto })
  list(): Promise<PrivacyTemplateListResponseDto> {
    return this.templates.list();
  }

  @Post('versions')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_PRIVACY_PDF_BYTES } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: [
        'file',
        'legalEntityId',
        'customerType',
        'noticeTextVersion',
        'consentTextVersion',
      ],
      properties: {
        file: { type: 'string', format: 'binary' },
        legalEntityId: { type: 'string', format: 'uuid' },
        customerType: { type: 'string', enum: ['PRIVATE', 'COMPANY'] },
        noticeTextVersion: { type: 'string' },
        consentTextVersion: { type: 'string' },
        requiresResign: { type: 'boolean' },
      },
    },
  })
  @ApiCreatedResponse({
    type: PrivacyTemplateVersionDto,
    description: 'A new DRAFT version with the first check result.',
  })
  upload(
    @Body() dto: UploadPrivacyTemplateVersionDto,
    @UploadedFile() file?: { buffer: Buffer; originalname: string },
  ): Promise<PrivacyTemplateVersionDto> {
    return this.templates.upload(dto, file);
  }

  @Patch('versions/:id')
  @ApiOkResponse({
    type: PrivacyTemplateVersionDto,
    description: 'Draft only; a published or retired version answers 409.',
  })
  update(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: UpdatePrivacyTemplateVersionDto,
  ): Promise<PrivacyTemplateVersionDto> {
    return this.templates.update(id, dto);
  }

  @Post('versions/:id/validate')
  @HttpCode(200)
  @ApiOkResponse({ type: PrivacyTemplateVersionDto })
  validate(
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<PrivacyTemplateVersionDto> {
    return this.templates.validate(id);
  }

  @Post('versions/:id/publish')
  @HttpCode(200)
  @ApiOkResponse({
    type: PrivacyTemplateVersionDto,
    description:
      'Publishes a checked draft and retires the previous published version. 422 names the failing field.',
  })
  publish(
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<PrivacyTemplateVersionDto> {
    return this.templates.publish(id);
  }

  @Post('versions/:id/retire')
  @HttpCode(200)
  @ApiOkResponse({ type: PrivacyTemplateVersionDto })
  retire(
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<PrivacyTemplateVersionDto> {
    return this.templates.retire(id);
  }
}
