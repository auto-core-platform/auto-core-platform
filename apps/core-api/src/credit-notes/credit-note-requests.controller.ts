import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { CreditNoteRequestsService } from './credit-note-requests.service.js';
import {
  CreateCreditNoteRequestDto,
  RejectCreditNoteRequestDto,
} from './dto/credit-note-request.dto.js';
import {
  CreditNoteRequestResponseDto,
  OpenCreditNoteRequestsResponseDto,
} from './dto/credit-note-request-response.dto.js';
import { CreditNoteResponseDto } from './dto/credit-note.dto.js';

@Controller()
@UseGuards(PermissionGuard)
export class CreditNoteRequestsController {
  constructor(private readonly requests: CreditNoteRequestsService) {}

  @Post('invoices/:id/credit-note-requests')
  @ApiOperation({ summary: 'Request a credit note (OWNER/ADMIN/SALES)' })
  @ApiCreatedResponse({ type: CreditNoteRequestResponseDto })
  create(
    @Param('id', ResourceIdPipe) invoiceId: string,
    @Body() dto: CreateCreditNoteRequestDto,
  ) {
    return this.requests.create(invoiceId, dto);
  }

  @Get('credit-note-requests')
  @ApiOperation({ summary: 'Open credit note requests of the active site' })
  @ApiOkResponse({ type: OpenCreditNoteRequestsResponseDto })
  listOpen() {
    return this.requests.listOpen();
  }

  @Post('credit-note-requests/:id/convert')
  @ApiOperation({
    summary:
      'Turn an open request into a credit note draft (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiCreatedResponse({ type: CreditNoteResponseDto })
  convert(@Param('id', ResourceIdPipe) requestId: string) {
    return this.requests.convert(requestId);
  }

  @Post('credit-note-requests/:id/reject')
  @ApiOperation({
    summary: 'Reject an open request with a reason (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiCreatedResponse({ type: CreditNoteRequestResponseDto })
  reject(
    @Param('id', ResourceIdPipe) requestId: string,
    @Body() dto: RejectCreditNoteRequestDto,
  ) {
    return this.requests.reject(requestId, dto.reason);
  }
}
