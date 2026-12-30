import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Patch,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
} from '@nestjs/swagger';
import {
  LegacyDocumentDetailDto,
  LegacyDocumentListResponseDto,
  ListLegacyDocumentsQueryDto,
  SetLegacyDocumentHoldDto,
} from './legacy-document.dto.js';
import { LegacyDocumentService } from './legacy-document.service.js';

@UseGuards(PermissionGuard)
@Controller('legacy-documents')
export class LegacyDocumentController {
  constructor(private readonly documents: LegacyDocumentService) {}

  @Get()
  @ApiOperation({ summary: 'List imported legacy documents (read-only)' })
  @ApiOkResponse({ type: LegacyDocumentListResponseDto })
  list(@Query() query: ListLegacyDocumentsQueryDto) {
    return this.documents.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Read one legacy document with lines by job' })
  @ApiOkResponse({ type: LegacyDocumentDetailDto })
  @ApiNotFoundResponse({ description: 'Legacy document was not found' })
  findOne(@Param('id', ResourceIdPipe) id: string) {
    return this.documents.findOne(id);
  }

  @Get(':id/pdf')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Download the original PDF of a legacy document' })
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  @ApiNotFoundResponse({ description: 'No original PDF stored' })
  getPdf(@Param('id', ResourceIdPipe) id: string): Promise<StreamableFile> {
    return this.documents.getPdf(id);
  }

  @Patch(':id/legal-hold')
  @ApiOperation({ summary: 'Set or release the legal hold (audited)' })
  @ApiOkResponse({ type: LegacyDocumentDetailDto })
  @ApiNotFoundResponse({ description: 'Legacy document was not found' })
  setLegalHold(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: SetLegacyDocumentHoldDto,
  ) {
    return this.documents.setLegalHold(id, dto);
  }
}
