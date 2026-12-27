import {
  Controller,
  Post,
  Delete,
  Body,
  Param,
  Get,
  Query,
  HttpCode,
  Patch,
  Headers,
  UseGuards,
  StreamableFile,
  UseInterceptors,
} from '@nestjs/common';
import { VendorBankMaskInterceptor } from '../vendor/vendor-bank-mask.interceptor.js';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import {
  ApiCreatedResponse,
  ApiExtraModels,
  ApiHeader,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  getSchemaPath,
} from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PurchaseService } from './purchase.service.js';
import { IDEMPOTENCY_KEY_HEADER } from '../customer/customer-create-idempotency.service.js';
import { CreatePurchaseOrderDto } from './dto/create-purchase-order.dto.js';
import { ReceivePurchaseOrderDto } from './dto/receive-items.dto.js';
import { AddPurchaseOrderItemsDto } from './dto/add-purchase-order-items.dto.js';
import { UpdatePurchaseOrderItemDto } from './dto/update-purchase-order-item.dto.js';
import { FindPurchaseOrdersQueryDto } from './dto/find-purchase-orders-query.dto.js';
import { UpdatePurchaseOrderDto } from './dto/update-purchase-order.dto.js';
import {
  PurchaseOrderCursorPageResponseDto,
  PurchaseOrderPaginatedResponseDto,
  PurchaseOrderResponseDto,
  PurchaseOrderItemResponseDto,
  PurchaseReceiptResponseDto,
} from './dto/purchase-order-response.dto.js';
import { PurchaseOrderQueryBuilder } from './purchase-order-query.builder.js';
import { ApiListCursorModeQuery } from '../common/dto/list-cursor-query.decorator.js';
import { CappedListCountResponseDto } from '../common/dto/list-cursor-response.dto.js';
import { SCOPE_CONTEXT_HEADER } from '../auth/scope-context/scope-context.constants.js';
import { PurchaseOrderHistoryService } from './purchase-order-history.service.js';
import { PurchaseOrderHistoryQueryDto } from './dto/purchase-order-history-query.dto.js';
import { PurchaseOrderHistoryResponseDto } from './dto/purchase-order-history-response.dto.js';
import { PurchaseOrderListService } from './purchase-order-list.service.js';
import { PurchaseOrderDispatchService } from './purchase-order-dispatch.service.js';
import { OrderFileService } from './order-file/order-file.service.js';
import { CancelPurchaseOrderDto } from './dto/cancel-purchase-order.dto.js';
import { SendPurchaseOrderDto } from './dto/send-purchase-order.dto.js';
import { PurchaseReceiptReversalService } from './purchase-receipt-reversal.service.js';
import {
  CorrectPurchaseReceiptDto,
  ReversePurchaseReceiptDto,
} from './dto/receipt-change.dto.js';

@UseInterceptors(VendorBankMaskInterceptor)
@Controller('purchase-orders')
@UseGuards(PermissionGuard)
export class PurchaseController {
  constructor(
    private readonly purchaseService: PurchaseService,
    private readonly purchaseOrderList: PurchaseOrderListService,
    private readonly dispatch: PurchaseOrderDispatchService,
    private readonly purchaseOrderHistory: PurchaseOrderHistoryService,
    private readonly receiptReversal: PurchaseReceiptReversalService,
    private readonly orderFiles: OrderFileService,
  ) {}

  @Post()
  @ApiCreatedResponse({ type: PurchaseOrderResponseDto })
  createPurchaseOrder(@Body() createPurchaseOrderDto: CreatePurchaseOrderDto) {
    return this.purchaseService.createPurchaseOrder(
      createPurchaseOrderDto.vendorId,
      createPurchaseOrderDto.items,
      createPurchaseOrderDto.confirmOtherBrands,
    );
  }

  @Post(':id/receive')
  @HttpCode(201)
  @ApiCreatedResponse({ type: PurchaseOrderResponseDto })
  @ApiHeader({
    name: IDEMPOTENCY_KEY_HEADER,
    required: false,
    description:
      'Optional. The same key (per tenant) with the same body books once; a repeat returns the order.',
  })
  receiveItems(
    @Param('id') orderId: string,
    @Body() receivePurchaseOrderDto: ReceivePurchaseOrderDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.purchaseService.receiveItems(
      orderId,
      receivePurchaseOrderDto.items,
      receivePurchaseOrderDto.warehouseRootId,
      {
        deliveryNoteNumber: receivePurchaseOrderDto.deliveryNoteNumber,
        receivedOn: receivePurchaseOrderDto.receivedOn,
        note: receivePurchaseOrderDto.note,
        confirmDuplicateDeliveryNote:
          receivePurchaseOrderDto.confirmDuplicateDeliveryNote,
      },
      idempotencyKey,
      {
        complaints: receivePurchaseOrderDto.complaints,
        wrongParts: receivePurchaseOrderDto.wrongParts,
      },
    );
  }

  @Get(':id/receipts')
  @ApiOkResponse({ type: [PurchaseReceiptResponseDto] })
  listReceipts(@Param('id') orderId: string) {
    return this.purchaseService.listReceipts(orderId);
  }

  @Post(':id/receipts/:receiptId/reverse')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Take a goods receipt back (stock, order, reservation)',
  })
  @ApiNoContentResponse()
  reverseReceipt(
    @Param('id', ResourceIdPipe) orderId: string,
    @Param('receiptId', ResourceIdPipe) receiptId: string,
    @Body() dto: ReversePurchaseReceiptDto,
  ) {
    return this.receiptReversal.reverse(orderId, receiptId, dto.reason);
  }

  @Patch(':id/receipts/:receiptId')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Correct delivery note number, date or note of a goods receipt',
  })
  @ApiNoContentResponse()
  correctReceipt(
    @Param('id', ResourceIdPipe) orderId: string,
    @Param('receiptId', ResourceIdPipe) receiptId: string,
    @Body() dto: CorrectPurchaseReceiptDto,
  ) {
    return this.purchaseService.correctReceipt(orderId, receiptId, dto);
  }

  @Post(':id/mark-as-sent')
  @HttpCode(200)
  @ApiOkResponse({ type: PurchaseOrderResponseDto })
  async markAsSent(@Param('id') id: string) {
    await this.orderFiles.assertClassicSendAllowed(id);
    return this.purchaseService.markAsSent(id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Cancel a sent purchase order (with reason); never deleted',
  })
  @ApiOkResponse({ type: PurchaseOrderResponseDto })
  cancel(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: CancelPurchaseOrderDto,
  ) {
    return this.purchaseService.cancel(
      id,
      dto.reason,
      dto.complaintForBilledGoods === true,
    );
  }

  @Post(':id/send')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'E-mail the order PDF to the vendor: first send, or again as change or cancellation',
  })
  @ApiOkResponse({ type: PurchaseOrderResponseDto })
  async send(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: SendPurchaseOrderDto,
  ) {
    await this.orderFiles.assertClassicSendAllowed(id);
    return this.dispatch.send(id, dto);
  }

  @Post(':id/supplier-informed')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Note that the vendor was told about a change on the phone',
  })
  @ApiOkResponse({ type: PurchaseOrderResponseDto })
  supplierInformed(@Param('id', ResourceIdPipe) id: string) {
    return this.dispatch.recordPhoneInformed(id);
  }

  @Get(':id/pdf')
  @ApiOperation({ summary: 'Purchase order PDF (letterhead, lines, totals)' })
  @ApiQuery({ name: 'language', required: false, enum: ['de', 'en'] })
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async getPdf(
    @Param('id', ResourceIdPipe) id: string,
    @Query('language') language?: string,
  ) {
    const { pdf, filename } = await this.dispatch.renderPdf(
      id,
      language === 'en' ? 'en' : 'de',
    );
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      disposition: `inline; filename="${filename.replace(/["\r\n]+/g, '_')}"`,
      length: pdf.length,
    });
  }

  @Get('capped-count')
  @ApiOperation({
    operationId: 'PurchaseController_cappedCount',
    summary: 'Bounded match count for the purchase order list (ADR-0035)',
  })
  @ApiQuery({ name: 'status', required: false, schema: { type: 'string' } })
  @ApiQuery({ name: 'search', required: false, schema: { type: 'string' } })
  @ApiHeader({ name: SCOPE_CONTEXT_HEADER, required: true })
  @ApiOkResponse({ type: CappedListCountResponseDto })
  cappedCount(
    @Query() query: FindPurchaseOrdersQueryDto,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
  ) {
    return this.purchaseOrderList.cappedListCount(
      {
        status: query.status,
        search: query.search,
        page: query.page,
        pageSize: query.pageSize,
      },
      scopeContext,
    );
  }

  @Get()
  @ApiExtraModels(
    PurchaseOrderPaginatedResponseDto,
    PurchaseOrderCursorPageResponseDto,
  )
  @ApiOkResponse({
    schema: {
      oneOf: [
        { $ref: getSchemaPath(PurchaseOrderPaginatedResponseDto) },
        { $ref: getSchemaPath(PurchaseOrderCursorPageResponseDto) },
      ],
    },
  })
  @ApiListCursorModeQuery()
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'Cursor mode only. Default 50, maximum 100.',
    schema: { type: 'integer', minimum: 1 },
  })
  @ApiHeader({
    name: SCOPE_CONTEXT_HEADER,
    required: false,
    description: 'Required in cursor mode (ADR-0038).',
  })
  async findAll(
    @Query() query: FindPurchaseOrdersQueryDto,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
  ) {
    if (query.pagination === 'cursor' || query.cursor) {
      return this.purchaseOrderList.findAllWithCursor(
        {
          status: query.status,
          search: query.search,
          sortField: query.sortField,
          sortDirection: query.sortDirection,
          limit: query.limit,
          cursor: query.cursor,
          page: query.page,
          pageSize: query.pageSize,
        },
        scopeContext,
      );
    }
    if (PurchaseOrderQueryBuilder.usesAdvancedQuery(query)) {
      const prismaQuery = PurchaseOrderQueryBuilder.toPrismaQuery(query);
      const result = PurchaseOrderQueryBuilder.sortsByTotal(query)
        ? await this.purchaseService.findAllByTotal(
            prismaQuery,
            query.sortDirection ?? 'asc',
            prismaQuery.skip ?? 0,
            prismaQuery.take ?? 50,
            query.search,
          )
        : await this.purchaseService.findAll(prismaQuery, query.search);
      return PurchaseOrderQueryBuilder.toPaginatedResponse(result, query);
    }

    const result = await this.purchaseService.findAll(
      PurchaseOrderQueryBuilder.toLegacyStatus(query),
    );
    return PurchaseOrderQueryBuilder.toLegacyPaginatedResponse(result);
  }

  @Get(':id')
  @ApiOkResponse({ type: PurchaseOrderResponseDto })
  findOne(@Param('id') id: string) {
    return this.purchaseService.findOne(id);
  }

  @Get(':id/history')
  @ApiOperation({
    summary: 'Purchase order history',
    description:
      'History of one order, newest first, paged by cursor: created, lines added, removed or changed (quantity and unit cost, old and new), sent and goods received, each with user and time.',
  })
  @ApiOkResponse({ type: PurchaseOrderHistoryResponseDto })
  getHistory(
    @Param('id') id: string,
    @Query() query: PurchaseOrderHistoryQueryDto,
  ) {
    return this.purchaseOrderHistory.getHistory(id, query.cursor);
  }

  @Patch(':id')
  @ApiOkResponse({ type: PurchaseOrderResponseDto })
  update(@Param('id') id: string, @Body() updateDto: UpdatePurchaseOrderDto) {
    return this.purchaseService.updatePurchaseOrder(id, updateDto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.purchaseService.remove(id);
  }

  @Get(':id/items')
  @ApiOkResponse({ type: [PurchaseOrderItemResponseDto] })
  getPurchaseOrderItems(@Param('id') id: string) {
    return this.purchaseService.getPurchaseOrderItems(id);
  }

  @Get(':id/items/:itemId')
  @ApiOkResponse({ type: PurchaseOrderItemResponseDto })
  getPurchaseOrderItem(
    @Param('id') orderId: string,
    @Param('itemId') itemId: string,
  ) {
    return this.purchaseService.getPurchaseOrderItem(orderId, itemId);
  }

  @Post(':id/items')
  @ApiCreatedResponse({ type: PurchaseOrderResponseDto })
  addItems(
    @Param('id') orderId: string,
    @Body() dto: AddPurchaseOrderItemsDto,
  ) {
    return this.purchaseService.addItemsToPurchaseOrder(
      orderId,
      dto.items,
      dto.confirmOtherBrands,
    );
  }

  @Patch(':id/items/:itemId')
  @ApiOkResponse({ type: PurchaseOrderResponseDto })
  updateItem(
    @Param('id') orderId: string,
    @Param('itemId') itemId: string,
    @Body() dto: UpdatePurchaseOrderItemDto,
  ) {
    return this.purchaseService.updatePurchaseOrderItem(orderId, itemId, dto);
  }

  @Delete(':id/items/:itemId')
  @ApiQuery({
    name: 'complaintForBilledGoods',
    required: false,
    schema: { type: 'boolean' },
  })
  deleteItem(
    @Param('id') orderId: string,
    @Param('itemId') itemId: string,
    @Query('complaintForBilledGoods') complaint?: string,
  ) {
    return this.purchaseService.deleteItemFromPurchaseOrder(
      orderId,
      itemId,
      complaint === 'true',
    );
  }
}
