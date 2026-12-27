import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpException,
  Logger,
  Param,
  ParseEnumPipe,
  Patch,
  Post,
  Put,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiProduces, ApiQuery, ApiTags } from '@nestjs/swagger';
import * as Sentry from '@sentry/node';
import { RequireCapability } from '../common/country-pack/effective-capabilities.guard.js';
import { PdfWorker } from '../common/pdf/index.js';
import { VehicleSaleService } from './vehicle-sale.service.js';
import { VehicleSaleNovaService } from './lines/vehicle-sale-nova.service.js';
import {
  SaveVehicleSaleNovaDto,
  VehicleSaleNovaProposalDto,
} from './dto/vehicle-sale-nova.dto.js';
import { VehicleSaleLineService } from './lines/vehicle-sale-line.service.js';
import {
  CreateVehicleSaleLineDto,
  PatchVehicleSaleLineDto,
} from './dto/vehicle-sale-line.dto.js';
import {
  CreateVehicleSaleInternalOrderDto,
  VehicleSaleAccessoryDto,
} from './dto/vehicle-sale-internal-order.dto.js';
import { VehicleSaleInternalOrderService } from './lines/vehicle-sale-internal-order.service.js';
import { VehicleSaleAccessoryService } from './lines/vehicle-sale-accessory.service.js';
import {
  INTERNAL_ORDER_RESOLUTIONS,
  type InternalOrderResolution,
} from './lines/vehicle-sale-internal-order.js';
import { VehicleSaleTransitionService } from './vehicle-sale-transition.service.js';
import { VehicleSaleFinalizeService } from './vehicle-sale-finalize.service.js';
import { VehicleSaleReversalService } from './vehicle-sale-reversal.service.js';
import { VehicleSaleTradeInService } from './vehicle-sale-trade-in.service.js';
import { VehicleSaleCancelService } from './vehicle-sale-cancel.service.js';
import { CancelVehicleSaleDto } from './dto/cancel-vehicle-sale.dto.js';
import { VehicleSaleKaufvertragPdfService } from './kaufvertrag/kaufvertrag-pdf.service.js';
import { CreateVehicleSaleDto } from './dto/create-vehicle-sale.dto.js';
import { FinalizeVehicleSaleDto } from './dto/finalize-vehicle-sale.dto.js';
import { PatchVehicleSaleDto } from './dto/patch-vehicle-sale.dto.js';
import { CorrectGewaehrleistungSnapshotDto } from './dto/correct-gewaehrleistung-snapshot.dto.js';
import { UpsertVehicleSaleTradeInDto } from './dto/upsert-vehicle-sale-trade-in.dto.js';
import { ReverseVehicleSaleDto } from './dto/reverse-vehicle-sale.dto.js';
import { VehicleSaleReversalStatusDto } from './dto/vehicle-sale-reversal-status.dto.js';
import { VehicleCostVisibility } from './vehicle-cost-visibility.js';
import { VehicleSaleTaxService } from './vehicle-sale-tax.service.js';
import { VehicleSaleFinancingService } from './financing/vehicle-sale-financing.service.js';
import { UpsertVehicleSaleFinancingDto } from './dto/vehicle-sale-financing.dto.js';
import { SetVehicleSaleMarginWaiverDto } from './dto/set-vehicle-sale-margin-waiver.dto.js';
import {
  InvoiceTaxCaseViewDto,
  SetInvoiceTaxCaseDto,
} from '../invoices/tax-case/dto/tax-case.dto.js';
import { PermissionGuard } from '../permissions/permission.guard.js';

/** Client errors (4xx) will not succeed on retry, so the task is dropped. Server errors are retried. */
function handleKaufvertragWorkerError(
  saleId: string,
  error: unknown,
  logger: Logger,
): void {
  const isNonRetryable =
    error instanceof HttpException && error.getStatus() < 500;
  if (!isNonRetryable) {
    throw error;
  }

  const message = error instanceof Error ? error.message : String(error);
  logger.warn(
    `Dropping non-retryable Kaufvertrag PDF worker error (vehicleSaleId=${saleId}): ${message}`,
  );
  Sentry.captureException(error, {
    level: 'warning',
    tags: { vehicleSaleId: saleId, operation: 'pdf.worker' },
  });
}

@ApiTags('vehicle-sales')
@UseGuards(PermissionGuard)
@Controller('vehicle-sales')
export class VehicleSaleController {
  private readonly logger = new Logger(VehicleSaleController.name);

  constructor(
    private readonly sales: VehicleSaleService,
    private readonly transitions: VehicleSaleTransitionService,
    private readonly finalizer: VehicleSaleFinalizeService,
    private readonly tradeIn: VehicleSaleTradeInService,
    private readonly reversal: VehicleSaleReversalService,
    private readonly kaufvertragPdf: VehicleSaleKaufvertragPdfService,
    private readonly costVisibility: VehicleCostVisibility,
    private readonly tax: VehicleSaleTaxService,
    private readonly cancellation: VehicleSaleCancelService,
    private readonly lines: VehicleSaleLineService,
    private readonly financing: VehicleSaleFinancingService,
    private readonly internalOrders: VehicleSaleInternalOrderService,
    private readonly accessories: VehicleSaleAccessoryService,
    private readonly nova: VehicleSaleNovaService,
  ) {}

  @Post()
  create(@Body() dto: CreateVehicleSaleDto) {
    return this.costVisibility.project(this.sales.create(dto));
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.costVisibility.project(this.sales.findOne(id));
  }

  @Patch(':id')
  updateDraft(@Param('id') id: string, @Body() dto: PatchVehicleSaleDto) {
    return this.costVisibility.project(this.transitions.updateDraft(id, dto));
  }

  @Post(':id/lines')
  addLine(@Param('id') id: string, @Body() dto: CreateVehicleSaleLineDto) {
    return this.costVisibility.project(this.lines.add(id, dto));
  }

  @Get(':id/nova-line')
  @RequireCapability('nova')
  @ApiOkResponse({ type: VehicleSaleNovaProposalDto })
  proposeNova(@Param('id') id: string) {
    return this.nova.proposal(id);
  }

  @Put(':id/nova-line')
  @RequireCapability('nova')
  saveNova(@Param('id') id: string, @Body() dto: SaveVehicleSaleNovaDto) {
    return this.costVisibility.project(this.nova.save(id, dto));
  }

  @Post(':id/nova-line/confirm')
  @RequireCapability('nova')
  confirmNova(@Param('id') id: string) {
    return this.costVisibility.project(this.nova.confirm(id));
  }

  @Patch(':id/lines/:lineId')
  updateLine(
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Body() dto: PatchVehicleSaleLineDto,
  ) {
    return this.costVisibility.project(this.lines.update(id, lineId, dto));
  }

  @Delete(':id/lines/:lineId')
  @ApiQuery({
    name: 'internal_order',
    required: false,
    enum: INTERNAL_ORDER_RESOLUTIONS,
  })
  removeLine(
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Query(
      'internal_order',
      new ParseEnumPipe(INTERNAL_ORDER_RESOLUTIONS, { optional: true }),
    )
    internalOrder?: InternalOrderResolution,
  ) {
    return this.costVisibility.project(
      this.lines.remove(id, lineId, internalOrder),
    );
  }

  @Get(':id/accessories')
  @ApiQuery({ name: 'search', required: false })
  @ApiOkResponse({ type: [VehicleSaleAccessoryDto] })
  searchAccessories(@Param('id') id: string, @Query('search') search?: string) {
    return this.accessories.search(id, search);
  }

  @Post(':id/internal-order')
  createInternalOrder(
    @Param('id') id: string,
    @Body() dto: CreateVehicleSaleInternalOrderDto,
  ) {
    return this.costVisibility.project(this.internalOrders.create(id, dto));
  }

  @Put(':id/margin-waiver')
  setMarginWaiver(
    @Param('id') id: string,
    @Body() dto: SetVehicleSaleMarginWaiverDto,
  ) {
    return this.costVisibility.project(
      this.tax.setMarginWaiver(id, dto.waived),
    );
  }

  @Get(':id/tax-case')
  @ApiOkResponse({ type: InvoiceTaxCaseViewDto })
  getTaxCase(@Param('id') id: string) {
    return this.tax.getTaxCase(id);
  }

  @Put(':id/tax-case')
  @ApiOkResponse({ type: InvoiceTaxCaseViewDto })
  setTaxCase(@Param('id') id: string, @Body() dto: SetInvoiceTaxCaseDto) {
    return this.tax.setTaxCase(id, dto);
  }

  @Put(':id/financing')
  setFinancing(
    @Param('id') id: string,
    @Body() dto: UpsertVehicleSaleFinancingDto,
  ) {
    return this.costVisibility.project(this.financing.upsert(id, dto));
  }

  @Delete(':id/financing')
  removeFinancing(@Param('id') id: string) {
    return this.costVisibility.project(this.financing.remove(id));
  }

  @Post(':id/finalize')
  finalize(@Param('id') id: string, @Body() dto: FinalizeVehicleSaleDto) {
    return this.costVisibility.project(
      this.finalizer.finalize(id, dto.confirmed, dto.keep_party_ids),
    );
  }

  @Post(':id/cancel')
  cancel(@Param('id') id: string, @Body() dto: CancelVehicleSaleDto) {
    return this.costVisibility.project(
      this.cancellation.cancel(
        id,
        dto.reason,
        dto.reservation_deposit_resolution,
        dto.internal_order_resolution,
        dto.reservation_deposit_payback_method,
        dto.down_payment_resolution,
      ),
    );
  }

  @Get(':id/reversal')
  @ApiOkResponse({ type: VehicleSaleReversalStatusDto })
  getReversalStatus(@Param('id') id: string) {
    return this.reversal.getStatus(id);
  }

  @Post(':id/reverse')
  @ApiOkResponse({ type: VehicleSaleReversalStatusDto })
  reverse(@Param('id') id: string, @Body() dto: ReverseVehicleSaleDto) {
    return this.reversal.reverse(id, dto.trade_in);
  }

  @Put(':id/trade-in')
  upsertTradeIn(
    @Param('id') id: string,
    @Body() dto: UpsertVehicleSaleTradeInDto,
  ) {
    return this.costVisibility.project(this.tradeIn.upsert(id, dto));
  }

  @Delete(':id/trade-in')
  removeTradeIn(@Param('id') id: string) {
    return this.costVisibility.project(this.tradeIn.remove(id));
  }

  @Post(':id/gewaehrleistung-correction')
  correctGewaehrleistungSnapshot(
    @Param('id') id: string,
    @Body() dto: CorrectGewaehrleistungSnapshotDto,
  ) {
    return this.costVisibility.project(
      this.transitions.correctGewaehrleistungSnapshot(id, dto),
    );
  }

  @Post(':id/kaufvertrag/pdf')
  @RequireCapability('kaufvertragAt')
  generateKaufvertragPdf(@Param('id') id: string) {
    const targetBaseUrl = process.env.CLOUD_TASKS_TARGET_BASE_URL ?? '';
    return this.kaufvertragPdf.requestGeneration(id, { targetBaseUrl });
  }

  @Post(':id/kaufvertrag/pdf/worker')
  @PdfWorker('vehicle-sale-kaufvertrag')
  async generateKaufvertragPdfWorker(@Param('id') id: string) {
    try {
      await this.kaufvertragPdf.generateNow(id);
    } catch (error) {
      handleKaufvertragWorkerError(id, error, this.logger);
    }
  }

  @Get(':id/kaufvertrag/pdf')
  @RequireCapability('kaufvertragAt')
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @ApiProduces('application/pdf')
  @ApiOkResponse({
    schema: {
      type: 'string',
      format: 'binary',
    },
  })
  async getKaufvertragPdf(@Param('id') id: string) {
    const pdf = await this.kaufvertragPdf.getPdf(id);
    const safeFilename = pdf.filename.replace(/["\r\n]+/g, '_');
    return new StreamableFile(pdf.stream, {
      type: pdf.contentType,
      disposition: `inline; filename="${safeFilename}"`,
      length: pdf.contentLength,
    });
  }
}
