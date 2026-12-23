import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiProduces,
} from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { DryRunRefused } from '../dry-run/dry-run.decorators.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { CreditNotePdfService } from './credit-note-pdf.service.js';
import { CreditNoteReversalService } from './credit-note-reversal.service.js';
import {
  CreditNoteReversalStateDto,
  ReverseCreditNoteDto,
} from './dto/credit-note-reversal.dto.js';
import { CreditNoteResponseDto } from './dto/credit-note.dto.js';

/** AUT-2954: "Storno der Gutschrift", the counter document of an issued credit note. */
@UseGuards(PermissionGuard)
@Controller('credit-notes')
export class CreditNoteReversalController {
  constructor(
    private readonly reversalService: CreditNoteReversalService,
    private readonly creditNotePdfService: CreditNotePdfService,
  ) {}

  @Get(':id/reversal')
  @ApiOkResponse({ type: CreditNoteReversalStateDto })
  getState(@Param('id', ResourceIdPipe) id: string) {
    return this.reversalService.getState(id);
  }

  @Post(':id/reversal')
  @DryRunRefused(
    'Reversing a credit note consumes a numbering sequence and creates an irreversible tax record',
  )
  @ApiCreatedResponse({ type: CreditNoteResponseDto })
  reverse(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: ReverseCreditNoteDto,
  ) {
    return this.reversalService.reverse(id, dto);
  }

  @Get(':id/reversal/pdf')
  @Header('Cache-Control', 'no-store')
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async getPdf(@Param('id', ResourceIdPipe) id: string) {
    const pdf = await this.creditNotePdfService.getReversalPdf(id);
    return new StreamableFile(pdf.stream, {
      type: 'application/pdf',
      disposition: `inline; filename="${pdf.filename}"`,
      length: pdf.contentLength ?? undefined,
    });
  }
}
