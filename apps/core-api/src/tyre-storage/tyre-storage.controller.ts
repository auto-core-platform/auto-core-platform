import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { ApiPaginatedResponse } from '../common/dto/paginated-response.dto.js';
import { ApiListCursorModeQuery } from '../common/dto/list-cursor-query.decorator.js';
import { CappedListCountResponseDto } from '../common/dto/list-cursor-response.dto.js';
import { SCOPE_CONTEXT_HEADER } from '../auth/scope-context/scope-context.constants.js';
import { TyreSetCursorListService } from './tyre-set-cursor-list.service.js';
import { MechanicAccessible } from '../common/decorators/mechanic-accessible.decorator.js';
import { TyreSetListQueryDto } from './dto/tyre-set-list-query.dto.js';
import {
  TyreSetCursorPageResponseDto,
  TyreSetListEnvelopeDto,
  TyreSetPaginatedResponseDto,
} from './dto/tyre-set-list-response.dto.js';
import {
  TyreBinOccupancyQueryDto,
  TyreBinOccupancyResponseDto,
} from './dto/tyre-bin-occupancy.dto.js';
import {
  BillTyreStorageFeeDto,
  CreateTyreSetDto,
  TyreSetLocationActionDto,
  TyreSetResponseDto,
  TyreStorageSettingsResponseDto,
  UpdateTyreSetDto,
  UpdateTyreStorageSettingsDto,
} from './dto/tyre-set.dto.js';
import {
  TyrePreparationResponseDto,
  TyrePrepareListResponseDto,
  TyrePrepareQueryDto,
  TyrePrepareTickDto,
  TyrePrepareUntickQueryDto,
} from './dto/tyre-prepare.dto.js';
import {
  TyreSwapReminderPreviewResponseDto,
  TyreSwapReminderRequestDto,
  TyreSwapReminderSendResponseDto,
} from './dto/tyre-swap-reminder.dto.js';
import { TyreSwapReminderService } from './tyre-swap-reminder.service.js';
import { TyrePrepareService } from './tyre-prepare.service.js';
import { TyreStorageService } from './tyre-storage.service.js';
import { TyreDisposalService } from './tyre-disposal.service.js';
import {
  DisposeTyreSetDto,
  TyreDisposalResponseDto,
  TyreSetDocumentResponseDto,
  UploadTyreSetDocumentBodyDto,
} from './dto/tyre-disposal.dto.js';
import { PURCHASE_DOCUMENT_MAX_BYTES } from '../purchase/purchase-invoice-document.helpers.js';
import { TyreSwapService } from './tyre-swap.service.js';
import { TyreSetSwapDto } from './dto/tyre-set-swap.dto.js';
import { TyreSetResolveService } from './tyre-set-resolve.service.js';
import { TyreSetResolveThrottlerGuard } from './tyre-set-resolve.throttling.js';
import {
  TyreSetResolveQueryDto,
  TyreSetResolveResponseDto,
} from './dto/tyre-set-resolve.dto.js';
import {
  TyreRackDto,
  TyreSetSearchQueryDto,
  TyreSetSearchResponseDto,
} from './dto/tyre-set-mechanic.dto.js';
import { TyreSetMechanicService } from './tyre-set-mechanic.service.js';
import {
  TyreSetElsewhereQueryDto,
  TyreSetElsewhereResponseDto,
} from './dto/tyre-set-elsewhere.dto.js';
import { TyreSetElsewhereService } from './tyre-set-elsewhere.service.js';

@ApiTags('tyre-sets')
@UseGuards(PermissionGuard)
@Controller('tyre-sets')
export class TyreStorageController {
  constructor(
    private readonly tyreStorageService: TyreStorageService,
    private readonly tyreSetCursorList: TyreSetCursorListService,
    private readonly tyreSetResolveService: TyreSetResolveService,
    private readonly tyrePrepareService: TyrePrepareService,
    private readonly tyreSwapReminder: TyreSwapReminderService,
    private readonly tyreDisposal: TyreDisposalService,
    private readonly tyreSwapService: TyreSwapService,
    private readonly tyreSetMechanic: TyreSetMechanicService,
    private readonly tyreSetElsewhere: TyreSetElsewhereService,
  ) {}

  @Get('settings')
  @ApiOperation({ summary: 'Tenant tyre storage season swap defaults' })
  @ApiOkResponse({ type: TyreStorageSettingsResponseDto })
  getSettings() {
    return this.tyreStorageService.getSettings();
  }

  @Put('settings')
  @ApiOperation({ summary: 'Update tenant tyre storage season swap defaults' })
  @ApiOkResponse({ type: TyreStorageSettingsResponseDto })
  updateSettings(@Body() dto: UpdateTyreStorageSettingsDto) {
    return this.tyreStorageService.updateSettings(dto);
  }

  @Get('due-for-swap')
  @ApiOperation({
    summary: 'List stored sets approaching planned swap (manual calling only)',
  })
  @ApiOkResponse({ type: TyreSetListEnvelopeDto })
  dueForSwap() {
    return this.tyreStorageService.listDueForSwap();
  }

  @Get('due-for-swap/export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @ApiOperation({ summary: 'CSV export for due-for-swap list' })
  @ApiHeader({
    name: 'Accept-Language',
    required: false,
    description: 'Export language (de or en); defaults to the user preference',
  })
  async exportDueForSwap(@Req() req: Request) {
    const language = req.get('Accept-Language');
    const locale =
      language && language.trim() !== '*'
        ? req.acceptsLanguages('de', 'en')
        : false;
    return this.tyreStorageService.exportDueForSwapCsv(
      locale === 'de' || locale === 'en' ? locale : undefined,
    );
  }

  @Post('due-for-swap/reminders/preview')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Preview the season-swap reminder: who is sendable, who is skipped and why (AUT-2100)',
  })
  @ApiOkResponse({ type: TyreSwapReminderPreviewResponseDto })
  previewSwapReminders(@Body() dto: TyreSwapReminderRequestDto) {
    return this.tyreSwapReminder.preview(dto);
  }

  @Post('due-for-swap/reminders')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Mail the season-swap reminder with booking link to customers with consent (AUT-2100)',
  })
  @ApiOkResponse({ type: TyreSwapReminderSendResponseDto })
  sendSwapReminders(@Body() dto: TyreSwapReminderRequestDto) {
    return this.tyreSwapReminder.send(dto);
  }

  @Get('prepare')
  @MechanicAccessible()
  @ApiOperation({ summary: 'Tyre jobs of the target day (Morgen vorbereiten)' })
  @ApiOkResponse({ type: TyrePrepareListResponseDto })
  prepareList(@Query() query: TyrePrepareQueryDto) {
    return this.tyrePrepareService.list(query.date);
  }

  @Get('by-customer/:customerId')
  @ApiPaginatedResponse(TyreSetResponseDto)
  byCustomer(@Param('customerId') customerId: string) {
    return this.tyreStorageService.findByCustomer(customerId);
  }

  @Get('by-vehicle/:vehicleId')
  @MechanicAccessible()
  @ApiOkResponse({ type: TyreSetListEnvelopeDto })
  byVehicle(@Param('vehicleId') vehicleId: string) {
    return this.tyreStorageService.findByVehicle(vehicleId);
  }

  @Get('elsewhere')
  @ApiOperation({
    summary: 'Where matching sets lie at the other sites of the caller',
  })
  @ApiOkResponse({ type: TyreSetElsewhereResponseDto })
  elsewhere(@Query() query: TyreSetElsewhereQueryDto) {
    return this.tyreSetElsewhere.find(query);
  }

  @Get('search')
  @MechanicAccessible()
  @ApiOperation({
    summary:
      'Workshop-floor search by plate, rack or bin and TS number, without customer data',
  })
  @ApiOkResponse({ type: TyreSetSearchResponseDto })
  search(@Query() query: TyreSetSearchQueryDto) {
    return this.tyreSetMechanic.search(query.q);
  }

  @Get('racks')
  @MechanicAccessible()
  @ApiOperation({ summary: 'Customer tyre racks of the active site' })
  @ApiOkResponse({ type: TyreRackDto, isArray: true })
  racks() {
    return this.tyreSetMechanic.racks();
  }

  @Get('bin-occupancy')
  @MechanicAccessible()
  @ApiOperation({
    summary: 'Sets stored in a bin and the next free bin of the rack',
  })
  @ApiOkResponse({ type: TyreBinOccupancyResponseDto })
  binOccupancy(@Query() query: TyreBinOccupancyQueryDto) {
    return this.tyreStorageService.binOccupancy(query);
  }

  @Get('capped-count')
  @ApiOperation({
    operationId: 'TyreStorageController_cappedCount',
    summary: 'Bounded match count for the tyre storage list (ADR-0035)',
  })
  @ApiHeader({ name: SCOPE_CONTEXT_HEADER, required: true })
  @ApiOkResponse({ type: CappedListCountResponseDto })
  cappedCount(
    @Query() query: TyreSetListQueryDto,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
  ) {
    return this.tyreSetCursorList.cappedListCount(query, scopeContext);
  }

  @Get()
  @ApiExtraModels(TyreSetPaginatedResponseDto, TyreSetCursorPageResponseDto)
  @ApiOkResponse({
    schema: {
      oneOf: [
        { $ref: getSchemaPath(TyreSetPaginatedResponseDto) },
        { $ref: getSchemaPath(TyreSetCursorPageResponseDto) },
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
    @Query() query: TyreSetListQueryDto,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
  ) {
    if (query.pagination === 'cursor' || query.cursor) {
      return this.tyreSetCursorList.findAllWithCursor(query, scopeContext);
    }
    return this.tyreStorageService.list(query);
  }

  @Get('resolve')
  @MechanicAccessible()
  @UseGuards(TyreSetResolveThrottlerGuard)
  @ApiOperation({
    summary:
      'Resolve a scanned label URL, set UUID, set number or 8-character code',
  })
  @ApiOkResponse({ type: TyreSetResolveResponseDto })
  resolve(@Query() query: TyreSetResolveQueryDto) {
    return this.tyreSetResolveService.resolve(query.code);
  }

  @Get(':id')
  @MechanicAccessible()
  @ApiOkResponse({ type: TyreSetResponseDto })
  findOne(@Param('id') id: string) {
    return this.tyreStorageService.findOne(id);
  }

  @Post()
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Repeats with the same key and payload return the first set (200).',
  })
  @ApiCreatedResponse({ type: TyreSetResponseDto })
  @ApiOkResponse({ type: TyreSetResponseDto })
  async create(
    @Body() dto: CreateTyreSetDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { response, replayed } =
      await this.tyreStorageService.createIdempotent(dto, idempotencyKey);
    if (replayed) res.status(HttpStatus.OK);
    return response;
  }

  @Post('swap')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Räderwechsel: hand out the stored set and store the removed one, both or nothing',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Repeats of a booked swap return the stored set without booking again.',
  })
  @ApiOkResponse({ type: TyreSetResponseDto })
  swap(
    @Body() dto: TyreSetSwapDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
  ) {
    return this.tyreSwapService.swap(dto, idempotencyKey);
  }

  @Patch(':id')
  @ApiOkResponse({ type: TyreSetResponseDto })
  update(@Param('id') id: string, @Body() dto: UpdateTyreSetDto) {
    return this.tyreStorageService.update(id, dto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.tyreStorageService.remove(id);
  }

  @Post(':id/check-in')
  @HttpCode(200)
  @MechanicAccessible()
  @ApiOkResponse({ type: TyreSetResponseDto })
  checkIn(@Param('id') id: string, @Body() dto: TyreSetLocationActionDto) {
    return this.tyreStorageService.checkIn(id, dto);
  }

  @Post(':id/customer-informed')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Record that the customer was told the tyres need replacing (AUT-4196)',
  })
  @ApiOkResponse({ type: TyreSetResponseDto })
  markCustomerInformed(@Param('id') id: string) {
    return this.tyreStorageService.markCustomerInformed(id);
  }

  @Post(':id/storage-fee')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Put the storage fee of the current season on an open work order (AUT-4159)',
  })
  @ApiOkResponse({ type: TyreSetResponseDto })
  billStorageFee(@Param('id') id: string, @Body() dto: BillTyreStorageFeeDto) {
    return this.tyreStorageService.billStorageFee(id, dto);
  }

  @Post(':id/check-out')
  @HttpCode(200)
  @MechanicAccessible()
  @ApiOkResponse({ type: TyreSetResponseDto })
  checkOut(@Param('id') id: string, @Body() dto: TyreSetLocationActionDto) {
    return this.tyreStorageService.checkOut(id, dto);
  }

  @Post(':id/move')
  @HttpCode(200)
  @MechanicAccessible()
  @ApiOkResponse({ type: TyreSetResponseDto })
  move(@Param('id') id: string, @Body() dto: TyreSetLocationActionDto) {
    return this.tyreStorageService.move(id, dto);
  }

  @Post(':id/dispose')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Dispose of a stored set (written consent) or mark it for disposal after 14 days (verbal consent)',
  })
  @ApiOkResponse({ type: TyreSetResponseDto })
  dispose(@Param('id') id: string, @Body() dto: DisposeTyreSetDto) {
    return this.tyreDisposal.dispose(id, dto);
  }

  @Get(':id/disposal')
  @ApiOkResponse({ type: TyreDisposalResponseDto })
  getDisposal(@Param('id') id: string) {
    return this.tyreDisposal.get(id);
  }

  @Post(':id/disposal/complete')
  @HttpCode(200)
  @ApiOkResponse({ type: TyreSetResponseDto })
  completeDisposal(@Param('id') id: string) {
    return this.tyreDisposal.complete(id);
  }

  @Post(':id/disposal/objection')
  @HttpCode(200)
  @ApiOkResponse({ type: TyreSetResponseDto })
  objectDisposal(@Param('id') id: string) {
    return this.tyreDisposal.object(id);
  }

  @Post(':id/disposal/revert')
  @HttpCode(200)
  @ApiOkResponse({ type: TyreSetResponseDto })
  revertDisposal(@Param('id') id: string) {
    return this.tyreDisposal.revert(id);
  }

  @Post(':id/documents')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: PURCHASE_DOCUMENT_MAX_BYTES },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: UploadTyreSetDocumentBodyDto })
  @ApiCreatedResponse({ type: TyreSetDocumentResponseDto })
  uploadDocument(
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body('kind') kind: string | undefined,
  ) {
    return this.tyreDisposal.uploadDocument(id, { file, kind });
  }

  @Post(':id/inspect')
  @HttpCode(200)
  @MechanicAccessible()
  @ApiOperation({
    summary: 'Record a tyre condition inspection (technicians allowed)',
  })
  @ApiOkResponse({ type: TyreSetResponseDto })
  inspect(@Param('id') id: string, @Body() dto: TyreSetLocationActionDto) {
    return this.tyreStorageService.inspect(id, dto);
  }

  @Put(':id/preparations')
  @MechanicAccessible()
  @ApiOperation({ summary: 'Mark a stored set as prepared for an order' })
  @ApiOkResponse({ type: TyrePreparationResponseDto })
  tickPreparation(@Param('id') id: string, @Body() dto: TyrePrepareTickDto) {
    return this.tyrePrepareService.tick(id, dto.workshopOrderId);
  }

  @Delete(':id/preparations')
  @MechanicAccessible()
  @ApiOperation({ summary: 'Undo the prepared mark (the row is kept)' })
  @ApiOkResponse({ type: TyrePreparationResponseDto })
  untickPreparation(
    @Param('id') id: string,
    @Query() query: TyrePrepareUntickQueryDto,
  ) {
    return this.tyrePrepareService.untick(
      id,
      query.workshopOrderId,
      query.expectedPreparedAt,
      query.returned === 'true',
    );
  }
}
