import { AbortWorkshopOrderDto } from './dto/abort-workshop-order.dto.js';
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { assertNoPageModeLimit } from '../common/list-cursor/index.js';
import {
  ApiCreatedResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { SCOPE_CONTEXT_HEADER } from '../auth/scope-context/scope-context.constants.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { WorkshopAppointmentTypeAccessGuard } from './workshop-appointment-type-access.guard.js';
import { ApiPaginatedResponse } from '../common/dto/paginated-response.dto.js';
import { CappedListCountResponseDto } from '../common/dto/list-cursor-response.dto.js';
import { DryRunSupported } from '../dry-run/dry-run.decorators.js';
import { RequireCapability } from '../common/country-pack/effective-capabilities.guard.js';
import { CreateDraftInvoiceResponseDto } from '../sales/dto/invoice-response.dto.js';
import {
  CancelWorkshopOrderDto,
  CancelWorkshopOrderPreviewResponseDto,
  CreateWorkshopOrderDto,
  SupplementaryBillingResponseDto,
  FindAllWorkshopOrdersQueryDto,
  UpdateWorkshopOrderDto,
  UndoWorkshopOrderNotesDto,
  WorkshopOrdersCappedCountQueryDto,
  WorkshopPickListQueryDto,
} from './dto/index.js';
import { WorkshopPickListRowDto } from './dto/pick-list-response.dto.js';
import { ReopenWorkshopOrderResponseDto } from './dto/reopen-cancelled-workshop-order.dto.js';
import { WorkshopBillingPreviewDto } from './dto/workshop-billing-preview.dto.js';
import { WorkshopOrderListService } from './workshop-order-list.service.js';
import {
  ApiWorkshopPaginationQueries,
  parsePaginationParams,
} from './workshop-controller.http-helpers.js';
import * as intake from './workshop-intake.service.js';
import {
  LastOdometerQueryDto,
  LastOdometerResponseDto,
} from './workshop-odometer.helpers.js';
import {
  PayerProposalQueryDto,
  PayerProposalResponseDto,
} from './dto/workshop-payer-proposal.dto.js';
import { WorkshopOrderPartyChangeStatusDto } from './dto/workshop-order-party-change.dto.js';
import { WorkshopOrderIntakeChangesResponseDto } from './dto/workshop-order-intake-changes.dto.js';
import { WorkshopOrderHistoryResponseDto } from './dto/workshop-order-history.dto.js';
import {
  VehicleOpenOrdersQueryDto,
  VehicleOpenOrdersResponseDto,
} from './dto/workshop-vehicle-open-orders.dto.js';
import { WorkshopOrderVatRatesResponseDto } from './dto/workshop-order-vat-rates.dto.js';
import * as invoice from './workshop-invoice.service.js';
import {
  ApiWorkshopOrderCreatedResponse,
  ApiWorkshopOrderOkResponse,
  ApiWorkshopOrderPaginatedResponse,
} from './workshop-orders.openapi-decorators.js';
import { ConfirmRecallBillingDto } from '../invoices/dto/confirm-recall-billing.dto.js';
import {
  UndoWorkshopIntakeDto,
  WorkshopIntakeUndoStatusDto,
} from './dto/undo-workshop-intake.dto.js';

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop')
export class WorkshopOrdersController {
  constructor(
    private readonly intakeService: intake.WorkshopIntakeService,
    private readonly invoiceService: invoice.WorkshopInvoiceService,
    private readonly orderList: WorkshopOrderListService,
  ) {}

  @Post('orders')
  @UseGuards(WorkshopAppointmentTypeAccessGuard)
  @RequireCapability('pickerl57a', { bodyFlag: 'createPickerlTask' })
  @ApiOperation({ operationId: 'WorkshopController_create' })
  @DryRunSupported()
  @ApiWorkshopOrderCreatedResponse()
  create(@Body() dto: CreateWorkshopOrderDto) {
    return this.intakeService.create(dto);
  }

  @Get('payer-proposal')
  @ApiOperation({
    operationId: 'WorkshopController_payerProposal',
    summary: 'Payer a new order for this vehicle and customer would get',
  })
  @ApiOkResponse({ type: PayerProposalResponseDto })
  @ApiNotFoundResponse({ description: 'Vehicle or customer was not found' })
  payerProposal(@Query() query: PayerProposalQueryDto) {
    return this.intakeService.payerProposal(query.vehicleId, query.customerId);
  }

  @Get('orders/capped-count')
  @ApiOperation({
    operationId: 'WorkshopController_cappedCount',
    summary: 'Bounded match count for the workshop order list (ADR-0035)',
  })
  @ApiHeader({ name: SCOPE_CONTEXT_HEADER, required: true })
  @ApiOkResponse({ type: CappedListCountResponseDto })
  cappedCount(
    @Query() query: WorkshopOrdersCappedCountQueryDto,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
  ) {
    return this.orderList.cappedListCount(query, scopeContext);
  }

  @Get('orders')
  @ApiOperation({ operationId: 'WorkshopController_findAll' })
  @ApiHeader({
    name: SCOPE_CONTEXT_HEADER,
    required: false,
    description: 'Required in cursor mode (ADR-0038).',
  })
  @ApiWorkshopPaginationQueries()
  @ApiWorkshopOrderPaginatedResponse()
  findAll(
    @Query() query: FindAllWorkshopOrdersQueryDto,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
  ) {
    if (query.pagination === 'cursor' || query.cursor) {
      return this.orderList.findAllWithCursor(query, scopeContext);
    }
    assertNoPageModeLimit(query.limit);
    const pagination = parsePaginationParams(query.page, query.pageSize);
    return this.intakeService.findAll({
      search: query.search,
      ...pagination,
      sortField: query.sortField,
      sortDirection: query.sortDirection,
      customerId: query.customerId,
      vehicleId: query.vehicleId,
      statuses: query.statuses,
      scheduledFrom: query.scheduledFrom,
      scheduledBefore: query.scheduledBefore,
      workshopDay: query.workshopDay,
      pickupFrom: query.pickupFrom,
      pickupBefore: query.pickupBefore,
      estimateStates: query.estimateStates,
      mechanicIds: query.mechanicIds,
      serviceAdvisorIds: query.serviceAdvisorIds,
      waitingTasks: query.waitingTasks,
      includeDue: query.includeDue,
      readyForPickup: query.readyForPickup,
      matchExactNumber: query.matchExactNumber,
    });
  }

  @Get('pick-list')
  @ApiOperation({
    operationId: 'WorkshopController_pickList',
    summary:
      'Orders with open pick quantity at the active site, filtered, sorted and paged server-side (AUT-2051)',
  })
  @ApiWorkshopPaginationQueries()
  @ApiPaginatedResponse(WorkshopPickListRowDto)
  pickList(@Query() query: WorkshopPickListQueryDto) {
    return this.intakeService.pickList({
      search: query.search,
      ...parsePaginationParams(query.page, query.pageSize),
      sortField: query.sortField,
      sortDirection: query.sortDirection,
      pickState: query.pickState,
      when: query.when,
      approval: query.approval,
      priority: query.priority,
    });
  }

  @Get('orders/last-odometer')
  @ApiOperation({
    operationId: 'WorkshopController_lastOdometer',
    summary:
      'Last known odometer of a vehicle (order history, else vehicle record)',
  })
  @ApiOkResponse({ type: LastOdometerResponseDto })
  lastOdometer(@Query() query: LastOdometerQueryDto) {
    return this.intakeService.lastOdometer(query.vehicleId);
  }

  @Get('orders/vehicle-open')
  @ApiOperation({
    operationId: 'WorkshopController_vehicleOpenOrders',
    summary:
      'Open and completed, not invoiced orders of a vehicle at the sites of the caller',
  })
  @ApiOkResponse({ type: VehicleOpenOrdersResponseDto })
  vehicleOpenOrders(@Query() query: VehicleOpenOrdersQueryDto) {
    return this.intakeService.vehicleOpenOrders(query.vehicleId);
  }

  @Get('orders/:id')
  @ApiOperation({ operationId: 'WorkshopController_findOne' })
  @ApiWorkshopOrderOkResponse()
  findOne(@Param('id') id: string) {
    return this.intakeService.findOne(id);
  }

  @Get('orders/:id/intake-changes')
  @ApiOperation({
    operationId: 'WorkshopController_intakeChanges',
    summary:
      'History of callback number, approval limit, odometer and fuel level changes',
  })
  @ApiOkResponse({ type: WorkshopOrderIntakeChangesResponseDto })
  intakeChanges(@Param('id') id: string) {
    return this.intakeService.intakeChanges(id);
  }

  @Get('orders/:id/history')
  @ApiOperation({
    operationId: 'WorkshopController_history',
    summary:
      'Who created the order and changed status, appointment, pickup time, mechanic, service advisor, problem and handover',
  })
  @ApiOkResponse({ type: WorkshopOrderHistoryResponseDto })
  history(@Param('id') id: string) {
    return this.intakeService.history(id);
  }

  @Get('orders/:id/vat-rates')
  @ApiOperation({
    operationId: 'WorkshopController_vatRates',
    summary: 'VAT rates an invoice draft of this order gets, per line type',
  })
  @ApiOkResponse({ type: WorkshopOrderVatRatesResponseDto })
  vatRates(@Param('id') id: string) {
    return this.intakeService.vatRates(id);
  }

  @Patch('orders/:id')
  @ApiOperation({ operationId: 'WorkshopController_updateOrder' })
  @ApiWorkshopOrderOkResponse()
  updateOrder(@Param('id') id: string, @Body() dto: UpdateWorkshopOrderDto) {
    return this.intakeService.updateOrder(id, dto);
  }

  @Post('orders/:id/notes/undo')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ operationId: 'WorkshopController_undoOrderNotes' })
  @ApiWorkshopOrderOkResponse()
  undoOrderNotes(
    @Param('id') id: string,
    @Body() dto: UndoWorkshopOrderNotesDto,
  ) {
    return this.intakeService.undoOrderNotes(id, dto);
  }

  @Get('orders/:id/billing-preview')
  @ApiOperation({
    operationId: 'WorkshopController_getBillingPreview',
    summary:
      'Shop supplies surcharge the invoice of this order would carry (AUT-4048)',
  })
  @ApiOkResponse({ type: WorkshopBillingPreviewDto })
  billingPreview(@Param('id') id: string) {
    return this.invoiceService.getBillingPreview(id);
  }

  @Get('orders/:id/intake-undo')
  @ApiOperation({
    operationId: 'WorkshopController_getIntakeUndoStatus',
    summary:
      'Whether the intake of an appointment can be taken back (AUT-3915)',
  })
  @ApiOkResponse({ type: WorkshopIntakeUndoStatusDto })
  intakeUndoStatus(@Param('id') id: string) {
    return this.intakeService.getIntakeUndoStatus(id);
  }

  @Get('orders/:id/party-change')
  @ApiOperation({
    operationId: 'WorkshopController_partyChangeStatus',
    summary:
      'Whether customer and vehicle of the order can still be changed (AUT-4030)',
  })
  @ApiOkResponse({ type: WorkshopOrderPartyChangeStatusDto })
  partyChangeStatus(@Param('id') id: string) {
    return this.intakeService.partyChangeStatus(id);
  }

  @Post('orders/:id/intake-undo')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'WorkshopController_undoIntake',
    summary: 'Take back the intake of an appointment (AUT-3915)',
  })
  @ApiWorkshopOrderOkResponse()
  undoIntake(@Param('id') id: string, @Body() dto: UndoWorkshopIntakeDto) {
    return this.intakeService.undoIntake(id, dto);
  }

  @Get('orders/:id/cancel-preview')
  @ApiOperation({
    operationId: 'WorkshopController_getCancelPreview',
    summary:
      'Preview staged and issued parts and their return bins before cancelling a workshop order (AUT-3124)',
  })
  @ApiOkResponse({ type: CancelWorkshopOrderPreviewResponseDto })
  cancelPreview(@Param('id') id: string) {
    return this.intakeService.getCancelPreview(id);
  }

  @Post('orders/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'WorkshopController_cancelOrder',
    summary:
      'Cancel a scheduled or checked-in order before work starts (AUT-1159)',
  })
  @DryRunSupported()
  @ApiWorkshopOrderOkResponse()
  cancelOrder(@Param('id') id: string, @Body() dto?: CancelWorkshopOrderDto) {
    return this.intakeService.cancelOrder(id, dto);
  }

  @Post('orders/:id/reopen-cancelled')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'WorkshopController_reopenCancelledOrder',
    summary:
      'Take the cancellation of a workshop order back; taken bays and missing stock are reported (AUT-4028)',
  })
  @ApiOkResponse({ type: ReopenWorkshopOrderResponseDto })
  reopenCancelledOrder(@Param('id') id: string) {
    return this.intakeService.reopenCancelledOrder(id);
  }

  @Post('orders/:id/abort')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'WorkshopController_abortOrder',
    summary:
      'Stop started work with a reason; bill nothing or the clocked time (AUT-3202)',
  })
  @ApiWorkshopOrderOkResponse()
  abortOrder(@Param('id') id: string, @Body() dto: AbortWorkshopOrderDto) {
    return this.intakeService.abortOrder(id, dto);
  }

  @Post('orders/:id/create-invoice')
  @ApiOperation({ operationId: 'WorkshopController_createInvoiceFromOrder' })
  @ApiCreatedResponse({ type: CreateDraftInvoiceResponseDto })
  createInvoiceFromOrder(
    @Param('id') id: string,
    @Body() dto?: ConfirmRecallBillingDto,
  ) {
    return this.invoiceService.createInvoiceFromOrder(
      id,
      dto?.recallBillingConfirmed,
    );
  }

  @Post('orders/:id/supplementary-billing')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'WorkshopController_startSupplementaryBilling',
    summary:
      'Reopen an invoiced order to bill new lines on an additional invoice (AUT-4049)',
  })
  @ApiOkResponse({ type: SupplementaryBillingResponseDto })
  startSupplementaryBilling(@Param('id') id: string) {
    return this.invoiceService.startSupplementaryBilling(id);
  }
}
