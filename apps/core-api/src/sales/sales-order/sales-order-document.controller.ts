import {
  Controller,
  Get,
  Param,
  ParseEnumPipe,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProduces,
} from '@nestjs/swagger';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import {
  SalesOrderDocumentKindEnum,
  type SalesOrderDocumentKind,
} from './sales-order-document.content.js';
import { SalesOrderDocumentService } from './sales-order-document.service.js';

@Controller('sales-orders')
@UseGuards(PermissionGuard)
export class SalesOrderDocumentController {
  constructor(private readonly documents: SalesOrderDocumentService) {}

  @Get(':id/document/:kind')
  @ApiOperation({
    summary:
      'Pick list (sorted by bin), delivery note (no prices) or order confirmation of a sales order as PDF; never prints the internal notes',
  })
  @ApiParam({ name: 'kind', enum: SalesOrderDocumentKindEnum })
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async document(
    @Param('id', ResourceIdPipe) id: string,
    @Param('kind', new ParseEnumPipe(SalesOrderDocumentKindEnum))
    kind: SalesOrderDocumentKind,
  ) {
    const { filename, pdf } = await this.documents.render(id, kind);
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      disposition: `attachment; filename="${filename}"`,
      length: pdf.length,
    });
  }
}
