import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiExtraModels,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { SCOPE_CONTEXT_HEADER } from '../auth/scope-context/scope-context.constants.js';
import { ApiListCursorModeQuery } from '../common/dto/list-cursor-query.decorator.js';
import { CappedListCountResponseDto } from '../common/dto/list-cursor-response.dto.js';
import {
  AddInventoryCountLinesDto,
  CancelInventoryCountDto,
  CompleteInventoryCountDto,
  CreateInventoryCountDto,
  PostInventoryCountDto,
  RequestInventoryRecountDto,
  WriteInventoryCountEntryDto,
} from './dto/inventory-count.dto.js';
import { InventoryCountListQueryDto } from './dto/inventory-count-list-query.dto.js';
import {
  InventoryCountCursorPageResponseDto,
  InventoryCountPostingPreviewDto,
  InventoryCountPostResponseDto,
  InventoryCountResponseDto,
} from './dto/inventory-count-response.dto.js';
import { InventoryCountProtocolDto } from './dto/inventory-count-protocol.dto.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { InventoryCountCursorListService } from './inventory-count-cursor-list.service.js';
import { InventoryCountProtocolService } from './inventory-count-protocol.service.js';
import { InventoryCountService } from './inventory-count.service.js';
import { PurchasePriceInterceptor } from '../permissions/purchase-price-visibility.js';

@ApiTags('inventory-counts')
@Controller('inventory-counts')
@UseGuards(PermissionGuard)
@UseInterceptors(PurchasePriceInterceptor)
export class InventoryCountController {
  constructor(
    private readonly service: InventoryCountService,
    private readonly cursorList: InventoryCountCursorListService,
    private readonly protocols: InventoryCountProtocolService,
  ) {}

  @Get('capped-count')
  @ApiOperation({
    operationId: 'InventoryCountController_cappedCount',
    summary: 'Bounded match count for the stocktake list (ADR-0035)',
  })
  @ApiHeader({ name: SCOPE_CONTEXT_HEADER, required: true })
  @ApiOkResponse({ type: CappedListCountResponseDto })
  cappedCount(
    @Query() query: InventoryCountListQueryDto,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
  ) {
    return this.cursorList.cappedListCount(query, scopeContext);
  }

  @Get()
  @ApiOperation({
    summary:
      'List stocktakes of the active site (newest 200 unpaged; `pagination=cursor` pages all, with search and filters)',
  })
  @ApiExtraModels(InventoryCountCursorPageResponseDto)
  @ApiOkResponse({
    schema: {
      oneOf: [
        {
          type: 'array',
          items: { $ref: getSchemaPath(InventoryCountResponseDto) },
        },
        { $ref: getSchemaPath(InventoryCountCursorPageResponseDto) },
      ],
    },
  })
  @ApiListCursorModeQuery()
  @ApiHeader({
    name: SCOPE_CONTEXT_HEADER,
    required: false,
    description: 'Required in cursor mode (ADR-0038).',
  })
  list(
    @Query() query: InventoryCountListQueryDto,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
  ) {
    if (query.pagination === 'cursor' || query.cursor) {
      return this.cursorList.findAllWithCursor(query, scopeContext);
    }
    return this.service.list();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a stocktake with lines and entries' })
  @ApiOkResponse({ type: InventoryCountResponseDto })
  detail(@Param('id') id: string) {
    return this.service.detail(id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a stocktake (IV-YYYY-NNNN, DRAFT)' })
  @ApiCreatedResponse({ type: InventoryCountResponseDto })
  create(@Body() dto: CreateInventoryCountDto) {
    return this.service.create(dto);
  }

  @Post(':id/open')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Open a draft stocktake and snapshot expected quantities',
  })
  @ApiOkResponse({ type: InventoryCountResponseDto })
  open(@Param('id') id: string) {
    return this.service.open(id);
  }

  @Post(':id/lines')
  @ApiOperation({
    summary: 'Add count lines (items found outside the snapshot)',
  })
  @ApiCreatedResponse({ type: InventoryCountResponseDto })
  addLines(@Param('id') id: string, @Body() dto: AddInventoryCountLinesDto) {
    return this.service.addLines(id, dto);
  }

  @Post(':id/lines/:lineId/entries')
  @ApiOperation({
    summary: 'Write an append-only count entry (recount adds a row)',
  })
  @ApiCreatedResponse({ type: InventoryCountResponseDto })
  writeEntry(
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Body() dto: WriteInventoryCountEntryDto,
  ) {
    return this.service.writeEntry(id, lineId, dto);
  }

  @Post(':id/finish')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Finish the caller counter session (no status change)',
  })
  @ApiOkResponse({ type: InventoryCountResponseDto })
  finishCounter(@Param('id') id: string) {
    return this.service.finishCounter(id);
  }

  @Post(':id/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Complete counting (COUNTING to COMPLETED)' })
  @ApiOkResponse({ type: InventoryCountResponseDto })
  complete(@Param('id') id: string, @Body() dto: CompleteInventoryCountDto) {
    return this.service.complete(id, dto);
  }

  @Post(':id/recount')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Send lines back for a recount (COMPLETED to COUNTING, entries are kept)',
  })
  @ApiOkResponse({ type: InventoryCountResponseDto })
  requestRecount(
    @Param('id') id: string,
    @Body() dto: RequestInventoryRecountDto,
  ) {
    return this.service.requestRecount(id, dto);
  }

  @Get(':id/posting-preview')
  @ApiOperation({
    summary: 'Preview what posting would book now (read-only)',
  })
  @ApiOkResponse({ type: InventoryCountPostingPreviewDto })
  postingPreview(@Param('id') id: string) {
    return this.service.postingPreview(id);
  }

  @Get(':id/protocol')
  @ApiOperation({
    summary:
      'Protocol of a completed or posted stocktake; values only with the right to purchase prices',
  })
  @ApiOkResponse({ type: InventoryCountProtocolDto })
  protocol(@Param('id') id: string) {
    return this.protocols.protocol(id);
  }

  @Post(':id/post')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Post differences as INVENTORY_COUNT adjustments, dated now',
  })
  @ApiOkResponse({ type: InventoryCountPostResponseDto })
  post(@Param('id') id: string, @Body() dto: PostInventoryCountDto) {
    return this.service.post(id, dto);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel a stocktake that is not posted' })
  @ApiOkResponse({ type: InventoryCountResponseDto })
  cancel(@Param('id') id: string, @Body() dto: CancelInventoryCountDto) {
    return this.service.cancel(id, dto.reason);
  }
}
