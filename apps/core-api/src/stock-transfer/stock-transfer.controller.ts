import {
  UseGuards,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Header,
  Param,
  ParseEnumPipe,
  Patch,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import {
  AcceptReturnStockTransferDto,
  ApproveStockTransferDto,
  CancelStockTransferDto,
  CreateStockTransferDto,
  FoundStockTransferDto,
  ReceiveStockTransferDto,
  RejectStockTransferDto,
  StockTransferOpenStepsQueryDto,
  ReturnStockTransferDto,
  ShipStockTransferDto,
  UpdateStockTransferDto,
  WriteOffStockTransferDto,
} from './dto/stock-transfer.dto.js';
import {
  StockTransferHistoryEventDto,
  StockTransferOpenStepsResponseDto,
  StockTransferResponseDto,
} from './dto/stock-transfer-response.dto.js';
import {
  StockTransferDocumentKindEnum,
  type StockTransferDocumentKind,
} from './stock-transfer-document.content.js';
import { StockTransferDocumentService } from './stock-transfer-document.service.js';
import { StockTransferHistoryService } from './stock-transfer-history.service.js';
import { StockTransferService } from './stock-transfer.service.js';
import { PermissionGuard } from '../permissions/permission.guard.js';

@ApiTags('stock-transfers')
@Controller('stock-transfers')
@UseGuards(PermissionGuard)
export class StockTransferController {
  constructor(
    private readonly stockTransferService: StockTransferService,
    private readonly historyService: StockTransferHistoryService,
    private readonly documentService: StockTransferDocumentService,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      'List same-GmbH stock transfers (membership on from or to; source bins redacted without from-site access)',
  })
  @ApiOkResponse({ type: [StockTransferResponseDto] })
  @ApiQuery({ name: 'workshopOrderId', required: false, type: String })
  list(@Query('workshopOrderId') workshopOrderId?: string) {
    return this.stockTransferService.list(workshopOrderId);
  }

  @Get('open-steps')
  @ApiOperation({
    summary:
      'Count transfer steps waiting at one site (403 without membership on the site)',
  })
  @ApiOkResponse({ type: StockTransferOpenStepsResponseDto })
  openSteps(@Query() query: StockTransferOpenStepsQueryDto) {
    return this.stockTransferService.countOpenSteps(query.siteId);
  }

  @Get(':id')
  @ApiOperation({
    summary:
      'Get a stock transfer (404 without membership on from or to; source bins redacted without from-site access)',
  })
  @ApiOkResponse({ type: StockTransferResponseDto })
  detail(@Param('id', ResourceIdPipe) id: string) {
    return this.stockTransferService.detail(id);
  }

  @Get(':id/history')
  @ApiOperation({
    summary:
      'Timeline of a stock transfer: who did each step and when (names, same access as detail)',
  })
  @ApiOkResponse({ type: [StockTransferHistoryEventDto] })
  history(@Param('id', ResourceIdPipe) id: string) {
    return this.historyService.history(id);
  }

  @Get(':id/document/:kind')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary:
      'Packing slip (pick list by bin, APPROVED/SHIPPED, from-site membership) or delivery note (SHIPPED/COMPLETED) as PDF with Code 128 of the transfer number',
  })
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async document(
    @Param('id', ResourceIdPipe) id: string,
    @Param('kind', new ParseEnumPipe(StockTransferDocumentKindEnum))
    kind: StockTransferDocumentKind,
  ) {
    const { filename, pdf } = await this.documentService.render(id, kind);
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      disposition: `attachment; filename="${filename}"`,
      length: pdf.length,
    });
  }

  @Post()
  @ApiOperation({
    summary: 'Create a stock transfer request (membership on from or to)',
  })
  @ApiCreatedResponse({ type: StockTransferResponseDto })
  create(@Body() dto: CreateStockTransferDto) {
    return this.stockTransferService.create(dto);
  }

  @Patch(':id')
  @ApiOperation({
    summary:
      'Edit a requested transfer (requester only; 409 once approved or changed meanwhile)',
  })
  @ApiOkResponse({ type: StockTransferResponseDto })
  update(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: UpdateStockTransferDto,
  ) {
    return this.stockTransferService.update(id, dto);
  }

  @Post(':id/approve')
  @ApiOperation({ summary: 'Approve a requested transfer (from OWNER/ADMIN)' })
  @ApiCreatedResponse({ type: StockTransferResponseDto })
  approve(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: ApproveStockTransferDto,
  ) {
    return this.stockTransferService.approve(id, dto);
  }

  @Post(':id/reject')
  @ApiOperation({ summary: 'Reject a requested transfer (from OWNER/ADMIN)' })
  @ApiCreatedResponse({ type: StockTransferResponseDto })
  reject(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: RejectStockTransferDto,
  ) {
    return this.stockTransferService.reject(id, dto);
  }

  @Post(':id/cancel')
  @ApiOperation({
    summary:
      'Cancel a requested/approved transfer (requester or from OWNER/ADMIN)',
  })
  @ApiCreatedResponse({ type: StockTransferResponseDto })
  cancel(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: CancelStockTransferDto,
  ) {
    return this.stockTransferService.cancel(id, dto);
  }

  @Post(':id/ship')
  @ApiOperation({
    summary:
      'Ship an approved transfer, in full or per line in part; the rest follows in a new approved transfer or is dropped (from-site membership)',
  })
  @ApiCreatedResponse({ type: StockTransferResponseDto })
  ship(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: ShipStockTransferDto,
  ) {
    return this.stockTransferService.ship(id, dto);
  }

  @Post(':id/receive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Receive shipped stock into a destination bin (to-site membership)',
  })
  @ApiOkResponse({ type: StockTransferResponseDto })
  receive(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: ReceiveStockTransferDto,
  ) {
    return this.stockTransferService.receive(id, dto);
  }

  @Post(':id/return')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Send unreceived stock back; it stays in transit until the source site accepts it (to-site membership or from OWNER/ADMIN)',
  })
  @ApiOkResponse({ type: StockTransferResponseDto })
  returnTransfer(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: ReturnStockTransferDto,
  ) {
    return this.stockTransferService.returnTransfer(id, dto);
  }

  @Post(':id/found')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Book "not arrived" quantities back to the source bin as found (from-site membership)',
  })
  @ApiOkResponse({ type: StockTransferResponseDto })
  found(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: FoundStockTransferDto,
  ) {
    return this.stockTransferService.found(id, dto);
  }

  @Post(':id/write-off')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Write "not arrived" quantities off as lost (from-site membership and stock.adjust)',
  })
  @ApiOkResponse({ type: StockTransferResponseDto })
  writeOff(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: WriteOffStockTransferDto,
  ) {
    return this.stockTransferService.writeOff(id, dto);
  }

  @Post(':id/accept-return')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Accept returned stock into a bin or the blocked location (from-site membership)',
  })
  @ApiOkResponse({ type: StockTransferResponseDto })
  acceptReturn(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: AcceptReturnStockTransferDto,
  ) {
    return this.stockTransferService.acceptReturn(id, dto);
  }
}
