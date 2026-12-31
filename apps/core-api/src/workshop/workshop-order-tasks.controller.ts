import {
  Headers,
  UseGuards,
  UseInterceptors,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Logger,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiHeader,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiBody,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { PurchasePriceInterceptor } from '../permissions/purchase-price-visibility.js';
import { DryRunSupported } from '../dry-run/dry-run.decorators.js';
import {
  AddWorkshopNoticeTaskDto,
  AddWorkshopTaskLineFromCatalogDto,
  AddWorkshopTaskLineFromCatalogResponseDto,
  AssignWorkshopPartRequestDto,
  SetWorkshopPartPickExclusionDto,
  CorrectWorkshopLaborEntryDto,
  CreateWorkshopTaskDto,
  WorkshopLaborEntryDto,
  PickWorkshopPartsDto,
  PreviewWorkshopPayerChangeDto,
  ReorderWorkshopTaskLinesDto,
  ReorderWorkshopTasksDto,
  UndoWorkshopPayerChangeDto,
  WorkshopPayerChangePreviewDto,
  PickWorkshopPartsResponseDto,
  ReduceIssuedPartLineDto,
  ReduceIssuedPartLineResponseDto,
  ReplaceWorkshopTaskLineItemsDto,
  ReturnStagedPartLineDto,
  UndoIssuePartLineDto,
  UpdateWorkshopInspectionDto,
  UpdateWorkshopTaskDto,
  WorkshopInspectionResponseDto,
  WorkshopPartRequestListDto,
  WorkshopPartRequestListQueryDto,
  ReleaseOrderedPickLineResponseDto,
  WorkshopPickAvailabilityResponseDto,
  WorkshopPickShortagesQueryDto,
  WorkshopPickShortagesResponseDto,
  WorkshopStagedBoxesResponseDto,
  WorkshopStagingTotesResponseDto,
  WorkshopTaskResponseDto,
} from './dto/index.js';
import {
  WorkshopPickScanCodeQueryDto,
  WorkshopPickScanCodeResponseDto,
} from './dto/workshop-pick-scan-lookup.dto.js';
import { WorkshopDeductionAccountDto } from './dto/workshop-deduction-account.dto.js';
import { WorkshopPartSuccessorsResponseDto } from './dto/workshop-part-successors.dto.js';
import * as line from './workshop-catalog-line.service.js';
import * as pick from './workshop-pick-parts.service.js';
import {
  PickNotFoundResponseDto,
  ReportPickNotFoundDto,
} from './dto/pick-not-found.dto.js';
import * as task from './workshop-task.service.js';
import { WorkshopPartLineActionsService } from './workshop-part-line-actions.service.js';
import { WorkshopPartRequestsService } from './workshop-part-requests.service.js';
import { WorkshopNoticeTaskService } from './workshop-notice-task.service.js';
import { WorkshopInspectionService } from './workshop-inspection.service.js';
import { WorkshopLaborEntryService } from './workshop-labor-entry.service.js';
import {
  ApiWorkshopDeleteTaskResponses,
  ApiWorkshopOrderOkResponse,
} from './workshop-orders.openapi-decorators.js';
import { WorkshopCoreLineService } from './workshop-core-line.service.js';
import {
  AddWorkshopCoreLineDto,
  SetWorkshopCoreValueDto,
  WorkshopCoreLineResponseDto,
} from './dto/workshop-core-line.dto.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { LaborCostRateWriteGuard } from '../labor/labor-cost-rate-write.guard.js';
import { TaskMechanicWriteGuard } from './workshop-task-mechanic-write.guard.js';
import { RequireCapability } from '../common/country-pack/effective-capabilities.guard.js';
import {
  ConfirmWorkshopLineFitmentDto,
  SetWorkshopLineFreeOfChargeDto,
} from './dto/workshop-line-mark.dto.js';

@ApiTags('Workshop')
@Controller('workshop')
@UseGuards(PermissionGuard)
export class WorkshopOrderTasksController {
  private readonly logger = new Logger(WorkshopOrderTasksController.name);

  constructor(
    private readonly catalogLineService: line.WorkshopCatalogLineService,
    private readonly inspectionService: WorkshopInspectionService,
    private readonly pickPartsService: pick.WorkshopPickPartsService,
    private readonly taskService: task.WorkshopTaskService,
    private readonly noticeTasks: WorkshopNoticeTaskService,
    private readonly partRequests: WorkshopPartRequestsService,
    private readonly partLineActions: WorkshopPartLineActionsService,
    private readonly laborEntries: WorkshopLaborEntryService,
    private readonly coreLines: WorkshopCoreLineService,
  ) {}

  private logAction(action: string) {
    this.logger.debug(action);
  }

  @Get('deduction-accounts')
  @ApiOperation({
    operationId: 'WorkshopController_listDeductionAccounts',
    summary: 'Revenue accounts for a deduction line on a workshop order',
  })
  @ApiOkResponse({ type: [WorkshopDeductionAccountDto] })
  listDeductionAccounts() {
    return this.taskService.listDeductionAccounts();
  }

  @Post('orders/:id/tasks')
  @RequireCapability('pickerl57a', { bodyFlag: 'isPickerl' })
  @ApiOperation({ operationId: 'WorkshopController_createTask' })
  @ApiCreatedResponse({ type: WorkshopTaskResponseDto })
  createTask(@Param('id') id: string, @Body() dto: CreateWorkshopTaskDto) {
    this.logAction('createTask');
    return this.taskService.createTask(id, dto);
  }

  @Post('orders/:id/notice-tasks')
  @ApiOperation({
    operationId: 'WorkshopController_addNoticeTask',
    summary: 'Add the task of an open campaign or recall notice to the order',
  })
  @ApiCreatedResponse({ type: WorkshopTaskResponseDto })
  @ApiConflictResponse({ description: 'Notice resolved or already planned' })
  addNoticeTask(
    @Param('id') orderId: string,
    @Body() dto: AddWorkshopNoticeTaskDto,
  ) {
    this.logAction('addNoticeTask');
    return this.noticeTasks.addTask(orderId, dto.notice_id);
  }

  @Post('orders/:id/tasks/:taskId/lines/from-catalog')
  @UseInterceptors(PurchasePriceInterceptor)
  @ApiOperation({
    operationId: 'WorkshopController_addTaskLineFromCatalog',
  })
  @HttpCode(200)
  @ApiOkResponse({ type: AddWorkshopTaskLineFromCatalogResponseDto })
  @ApiUnauthorizedResponse({ description: 'Invalid catalog hit token' })
  @ApiConflictResponse({ description: 'Catalog hit context conflict' })
  addTaskLineFromCatalog(
    @Param('id') orderId: string,
    @Param('taskId') taskId: string,
    @Body() dto: AddWorkshopTaskLineFromCatalogDto,
  ) {
    this.logAction('addTaskLineFromCatalog');
    return this.catalogLineService.addLineFromCatalog(orderId, taskId, dto);
  }

  @Get('part-requests')
  @ApiOperation({
    operationId: 'WorkshopController_listPartRequests',
    summary: 'Open parts without a catalog article (mechanic and advisor)',
  })
  @ApiOkResponse({ type: WorkshopPartRequestListDto })
  listPartRequests(@Query() query: WorkshopPartRequestListQueryDto) {
    this.logAction('listPartRequests');
    return this.partRequests.list(query.status);
  }

  @Post('part-requests/:lineItemId/assign')
  @HttpCode(200)
  @ApiOperation({
    operationId: 'WorkshopController_assignPartRequest',
    summary: 'Link a part request to a catalog article so it can be picked',
  })
  @ApiOkResponse({ description: 'The line is now waiting for picking.' })
  assignPartRequest(
    @Param('lineItemId') lineItemId: string,
    @Body() dto: AssignWorkshopPartRequestDto,
  ) {
    this.logAction('assignPartRequest');
    return this.partRequests.assign(lineItemId, dto);
  }

  @Post('part-requests/:lineItemId/assign/undo')
  @HttpCode(200)
  @ApiOperation({
    operationId: 'WorkshopController_undoPartRequestAssignment',
    summary: 'Undo the article assignment of a part request',
  })
  @ApiOkResponse({ description: 'The request is open again.' })
  undoPartRequestAssignment(@Param('lineItemId') lineItemId: string) {
    this.logAction('undoPartRequestAssignment');
    return this.partRequests.undoAssign(lineItemId);
  }

  @Post('part-requests/:lineItemId/pick-exclusion')
  @HttpCode(200)
  @ApiOperation({
    operationId: 'WorkshopController_setPartPickExclusion',
    summary: 'Exclude a free-text part line from picking, or take it back',
  })
  @ApiOkResponse({ description: 'The exclusion is stored.' })
  setPartPickExclusion(
    @Param('lineItemId') lineItemId: string,
    @Body() dto: SetWorkshopPartPickExclusionDto,
  ) {
    this.logAction('setPartPickExclusion');
    return this.partRequests.setPickExclusion(lineItemId, dto.excluded);
  }

  @Post('part-requests/:lineItemId/cancel')
  @HttpCode(200)
  @ApiOperation({
    operationId: 'WorkshopController_cancelPartRequest',
    summary: 'Cancel an open free-text part request',
  })
  @ApiOkResponse({ description: 'The request is now cancelled.' })
  async cancelPartRequest(@Param('lineItemId') lineItemId: string) {
    this.logAction('cancelPartRequest');
    await this.partLineActions.cancelRequest(lineItemId);
    return { id: lineItemId };
  }

  @Post('orders/:orderId/tasks/:taskId/line-items/:lineId/core-lines')
  @ApiOperation({
    operationId: 'WorkshopController_addCoreLine',
    summary: 'Add a core charge, battery deposit or core value line to a part',
  })
  @ApiCreatedResponse({ type: WorkshopCoreLineResponseDto })
  addCoreLine(
    @Param('orderId') orderId: string,
    @Param('taskId') taskId: string,
    @Param('lineId') lineId: string,
    @Body() dto: AddWorkshopCoreLineDto,
  ) {
    this.logAction('addCoreLine');
    return this.coreLines.addCoreLine(orderId, taskId, lineId, dto);
  }

  @Patch('orders/:orderId/tasks/:taskId/line-items/:lineId/core-value')
  @ApiOperation({
    operationId: 'WorkshopController_setCoreValue',
    summary: 'DE: actual core value of an exchange part line',
  })
  @ApiOkResponse({ type: WorkshopCoreLineResponseDto })
  setCoreValue(
    @Param('orderId') orderId: string,
    @Param('taskId') taskId: string,
    @Param('lineId') lineId: string,
    @Body() dto: SetWorkshopCoreValueDto,
  ) {
    this.logAction('setCoreValue');
    return this.coreLines.setCoreValue(orderId, taskId, lineId, dto);
  }

  @Post('orders/:orderId/tasks/:taskId/line-items/:lineId/issue')
  @HttpCode(200)
  @ApiOperation({
    operationId: 'WorkshopController_issuePartLine',
    summary:
      'Issue the staged quantity of a part line (books it out of the tote)',
  })
  @ApiOkResponse({ description: 'The staged quantity is issued.' })
  async issuePartLine(
    @Param('orderId') orderId: string,
    @Param('taskId') taskId: string,
    @Param('lineId') lineId: string,
  ) {
    this.logAction('issuePartLine');
    await this.partLineActions.issue(orderId, taskId, lineId);
    return { id: lineId };
  }

  @Post('orders/:orderId/tasks/:taskId/line-items/:lineId/undo-issue')
  @HttpCode(200)
  @ApiOperation({
    operationId: 'WorkshopController_undoIssuePartLine',
    summary: 'Undo the latest issue of a part line (counter-booking)',
  })
  @ApiBody({ type: UndoIssuePartLineDto, required: false })
  @ApiOkResponse({
    description:
      'The issued quantity is staged again, or back in the given bin when it was issued before the cutover.',
  })
  async undoIssuePartLine(
    @Param('orderId') orderId: string,
    @Param('taskId') taskId: string,
    @Param('lineId') lineId: string,
    @Body() dto?: UndoIssuePartLineDto,
  ) {
    this.logAction('undoIssuePartLine');
    await this.partLineActions.undoIssue(
      orderId,
      taskId,
      lineId,
      dto?.returnLocationId,
    );
    return { id: lineId };
  }

  @Post('orders/:orderId/tasks/:taskId/line-items/:lineId/return-staged')
  @HttpCode(200)
  @ApiOperation({
    operationId: 'WorkshopController_returnStagedPartLine',
    summary:
      'Return full or partial staged quantity of a part line back to a storage bin',
  })
  @ApiOkResponse({
    description: 'The staged quantity was returned to stock.',
  })
  returnStagedPartLine(
    @Param('orderId') orderId: string,
    @Param('taskId') taskId: string,
    @Param('lineId') lineId: string,
    @Body() dto: ReturnStagedPartLineDto,
  ) {
    this.logAction('returnStagedPartLine');
    return this.partLineActions.returnStaged(orderId, taskId, lineId, dto);
  }

  @Post('orders/:orderId/tasks/:taskId/line-items/:lineId/reduce-issued')
  @HttpCode(200)
  @ApiOperation({
    operationId: 'WorkshopController_reduceIssuedPartLine',
    summary:
      'Lower a part line below its issued quantity and return the difference to a storage bin (AUT-4827)',
  })
  @ApiOkResponse({
    description: 'The line is lowered and the difference is back in stock.',
    type: ReduceIssuedPartLineResponseDto,
  })
  reduceIssuedPartLine(
    @Param('orderId') orderId: string,
    @Param('taskId') taskId: string,
    @Param('lineId') lineId: string,
    @Body() dto: ReduceIssuedPartLineDto,
  ) {
    this.logAction('reduceIssuedPartLine');
    return this.partLineActions.reduceIssued(orderId, taskId, lineId, dto);
  }

  @Get('pick-staged')
  @ApiOperation({
    operationId: 'WorkshopController_getStagedBoxes',
    summary:
      'Boxes of the active site that still hold staged parts, longest standing first (AUT-4092)',
  })
  @ApiOkResponse({ type: WorkshopStagedBoxesResponseDto })
  getStagedBoxes() {
    this.logAction('getStagedBoxes');
    return this.pickPartsService.getStagedBoxes();
  }

  @Get('pick-shortages')
  @ApiOperation({ operationId: 'WorkshopController_getPickShortages' })
  @ApiOkResponse({
    description:
      'Orders of the given ids that have a Fehlmenge at the active site.',
    type: WorkshopPickShortagesResponseDto,
  })
  getPickShortages(@Query() query: WorkshopPickShortagesQueryDto) {
    this.logAction('getPickShortages');
    return this.pickPartsService.getPickShortageOrderIds(query.orderIds);
  }

  @Get('orders/:id/pick-availability')
  @ApiOperation({ operationId: 'WorkshopController_getPickAvailability' })
  @ApiOkResponse({
    description:
      'Shortage (Fehlmenge) per pickable part line at the active site.',
    type: WorkshopPickAvailabilityResponseDto,
  })
  getPickAvailability(@Param('id') orderId: string) {
    this.logAction('getPickAvailability');
    return this.pickPartsService.getPickAvailability(orderId);
  }

  @Get('orders/:id/part-successors')
  @ApiOperation({ operationId: 'WorkshopController_getPartSuccessors' })
  @ApiOkResponse({
    description:
      'Last part of the supersession chain for each superseded part on the order.',
    type: WorkshopPartSuccessorsResponseDto,
  })
  getPartSuccessors(@Param('id') orderId: string) {
    this.logAction('getPartSuccessors');
    return this.pickPartsService.getPartSuccessors(orderId);
  }

  @Post('orders/:id/pick-lines/:lineId/release-ordered')
  @ApiOperation({ operationId: 'WorkshopController_releaseOrderedPickLine' })
  @ApiCreatedResponse({
    description:
      'Releases the ordered quantity of a part line from its requisition or purchase order so free stock can be picked.',
    type: ReleaseOrderedPickLineResponseDto,
  })
  releaseOrderedPickLine(
    @Param('id') orderId: string,
    @Param('lineId') lineId: string,
  ) {
    this.logAction('releaseOrderedPickLine');
    return this.pickPartsService.releaseOrderedLine(orderId, lineId);
  }

  @Post('orders/:id/pick-lines/:lineId/not-found')
  @ApiOperation({ operationId: 'WorkshopController_reportPickNotFound' })
  @ApiCreatedResponse({
    description:
      'Reports that a bin holds less than the system says: frees the reservation, flags the bin for a recount.',
    type: PickNotFoundResponseDto,
  })
  reportPickNotFound(
    @Param('id') orderId: string,
    @Param('lineId') lineId: string,
    @Body() dto: ReportPickNotFoundDto,
  ) {
    this.logAction('reportPickNotFound');
    return this.pickPartsService.reportNotFound(orderId, lineId, dto);
  }

  @Post('orders/:id/pick-box-returned')
  @HttpCode(200)
  @ApiOperation({
    operationId: 'WorkshopController_confirmPickBoxReturned',
    summary:
      'Confirm that the staged box of a cancelled order went back to stock (frees its tote)',
  })
  @ApiOkResponse({ description: 'The tote is free again.' })
  confirmPickBoxReturned(@Param('id') orderId: string) {
    this.logAction('confirmPickBoxReturned');
    return this.pickPartsService.confirmBoxReturned(orderId);
  }

  @Get('orders/:id/staging-totes')
  @ApiOperation({ operationId: 'WorkshopController_getStagingTotes' })
  @ApiOkResponse({
    description: 'Staging totes of the active site, occupied ones named.',
    type: WorkshopStagingTotesResponseDto,
  })
  getStagingTotes(@Param('id') orderId: string) {
    this.logAction('getStagingTotes');
    return this.pickPartsService.getStagingTotes(orderId);
  }

  @Get('orders/:id/pick-scan-code')
  @ApiOperation({ operationId: 'WorkshopController_lookupPickScanCode' })
  @ApiOkResponse({
    description: 'Article behind a scanned code, null when unknown.',
    type: WorkshopPickScanCodeResponseDto,
  })
  lookupPickScanCode(
    @Param('id') orderId: string,
    @Query() query: WorkshopPickScanCodeQueryDto,
  ) {
    this.logAction('lookupPickScanCode');
    return this.pickPartsService.lookupScanCode(orderId, query.code);
  }

  @Post('orders/:id/pick-parts')
  @ApiOperation({ operationId: 'WorkshopController_pickParts' })
  @ApiCreatedResponse({
    description: 'Workshop parts pick transfer summary.',
    type: PickWorkshopPartsResponseDto,
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Key of one booking, chosen by the device. A repeat with the same key and body books nothing and returns the first answer.',
  })
  pickParts(
    @Param('id') orderId: string,
    @Body() dto: PickWorkshopPartsDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.logAction('pickParts');
    return this.pickPartsService.pickParts(orderId, dto, idempotencyKey);
  }

  @Patch('orders/:orderId/task-order')
  @ApiOperation({ operationId: 'WorkshopController_reorderTasks' })
  @ApiWorkshopOrderOkResponse()
  reorderTasks(
    @Param('orderId') orderId: string,
    @Body() dto: ReorderWorkshopTasksDto,
  ) {
    this.logAction('reorderTasks');
    return this.taskService.reorderTasks(orderId, dto.taskIds);
  }

  @Patch('orders/:orderId/tasks/:taskId/line-order')
  @ApiOperation({ operationId: 'WorkshopController_reorderTaskLines' })
  @ApiWorkshopOrderOkResponse()
  reorderTaskLines(
    @Param('orderId') orderId: string,
    @Param('taskId') taskId: string,
    @Body() dto: ReorderWorkshopTaskLinesDto,
  ) {
    this.logAction('reorderTaskLines');
    return this.taskService.reorderTaskLines(orderId, taskId, dto.lineIds);
  }

  @Post('orders/:orderId/tasks/:taskId/line-items/:lineId/copy')
  @ApiOperation({ operationId: 'WorkshopController_copyTaskLine' })
  @ApiWorkshopOrderOkResponse()
  @HttpCode(200)
  copyTaskLine(
    @Param('orderId') orderId: string,
    @Param('taskId') taskId: string,
    @Param('lineId') lineId: string,
  ) {
    this.logAction('copyTaskLine');
    return this.taskService.copyTaskLine(orderId, taskId, lineId);
  }

  @Post('orders/:orderId/tasks/:taskId/line-items/:lineId/free-of-charge')
  @ApiOperation({ operationId: 'WorkshopController_setLineFreeOfCharge' })
  @ApiWorkshopOrderOkResponse()
  @HttpCode(200)
  setLineFreeOfCharge(
    @Param('orderId') orderId: string,
    @Param('taskId') taskId: string,
    @Param('lineId') lineId: string,
    @Body() dto: SetWorkshopLineFreeOfChargeDto,
  ) {
    this.logAction('setLineFreeOfCharge');
    return this.taskService.setLineFreeOfCharge(
      orderId,
      taskId,
      lineId,
      dto.freeOfCharge,
    );
  }

  @Post('orders/:orderId/tasks/:taskId/line-items/:lineId/fitment-check')
  @ApiOperation({ operationId: 'WorkshopController_confirmLineFitment' })
  @ApiWorkshopOrderOkResponse()
  @HttpCode(200)
  confirmLineFitment(
    @Param('orderId') orderId: string,
    @Param('taskId') taskId: string,
    @Param('lineId') lineId: string,
    @Body() dto: ConfirmWorkshopLineFitmentDto,
  ) {
    this.logAction('confirmLineFitment');
    return this.taskService.confirmLineFitment(
      orderId,
      taskId,
      lineId,
      dto.itemNo,
    );
  }

  @Patch('orders/:orderId/tasks/:taskId')
  @ApiOperation({ operationId: 'WorkshopController_updateTask' })
  @UseGuards(TaskMechanicWriteGuard)
  @ApiWorkshopOrderOkResponse()
  updateTask(
    @Param('orderId') orderId: string,
    @Param('taskId') taskId: string,
    @Body() dto: UpdateWorkshopTaskDto,
  ) {
    this.logAction('updateTask');
    return this.taskService.updateTask(orderId, taskId, dto);
  }

  @Post('orders/:orderId/tasks/:taskId/price-change/preview')
  @HttpCode(200)
  @ApiOperation({
    operationId: 'WorkshopController_previewPayerChange',
    summary: 'Old and new line prices for another cost bearer or payer',
  })
  @ApiOkResponse({ type: WorkshopPayerChangePreviewDto })
  previewPayerChange(
    @Param('orderId') orderId: string,
    @Param('taskId') taskId: string,
    @Body() dto: PreviewWorkshopPayerChangeDto,
  ) {
    this.logAction('previewPayerChange');
    return this.taskService.previewPayerChange(orderId, taskId, dto);
  }

  @Post('orders/:orderId/tasks/:taskId/price-change/undo')
  @HttpCode(200)
  @ApiOperation({
    operationId: 'WorkshopController_undoPayerChange',
    summary: 'Restore payer, prices and discounts of one payer change',
  })
  @ApiWorkshopOrderOkResponse()
  undoPayerChange(
    @Param('orderId') orderId: string,
    @Param('taskId') taskId: string,
    @Body() dto: UndoWorkshopPayerChangeDto,
  ) {
    this.logAction('undoPayerChange');
    return this.taskService.undoPayerChange(orderId, taskId, dto.changeId);
  }

  @Get('orders/:orderId/tasks/:taskId/labor-entries')
  @ApiOperation({
    operationId: 'WorkshopController_listTaskLaborEntries',
    summary: 'Clocked time entries of a task, flagged when outside attendance',
  })
  @ApiOkResponse({ type: WorkshopLaborEntryDto, isArray: true })
  listTaskLaborEntries(
    @Param('orderId') orderId: string,
    @Param('taskId') taskId: string,
  ) {
    this.logAction('listTaskLaborEntries');
    return this.laborEntries.list(orderId, taskId);
  }

  @Patch('orders/:orderId/tasks/:taskId/labor-entries/:entryId')
  @ApiOperation({
    operationId: 'WorkshopController_correctTaskLaborEntry',
    summary: 'Correct a clocked time entry with a reason (logged)',
  })
  @ApiOkResponse({ type: WorkshopLaborEntryDto })
  correctTaskLaborEntry(
    @Param('orderId') orderId: string,
    @Param('taskId') taskId: string,
    @Param('entryId') entryId: string,
    @Body() dto: CorrectWorkshopLaborEntryDto,
  ) {
    this.logAction('correctTaskLaborEntry');
    return this.laborEntries.correct(orderId, taskId, entryId, dto);
  }

  @Get('orders/:orderId/tasks/:taskId/checklist')
  @ApiOperation({ operationId: 'WorkshopController_getTaskChecklist' })
  @ApiOkResponse({
    description: 'Task inspection checklist.',
    type: WorkshopInspectionResponseDto,
  })
  getTaskChecklist(
    @Param('orderId') orderId: string,
    @Param('taskId') taskId: string,
  ) {
    this.logAction('getTaskChecklist');
    return this.inspectionService.getTaskChecklist(orderId, taskId);
  }

  @Patch('orders/:orderId/tasks/:taskId/checklist')
  @ApiOperation({ operationId: 'WorkshopController_updateTaskChecklist' })
  @ApiOkResponse({
    description: 'Updated task inspection checklist.',
    type: WorkshopInspectionResponseDto,
  })
  updateTaskChecklist(
    @Param('orderId') orderId: string,
    @Param('taskId') taskId: string,
    @Body() dto: UpdateWorkshopInspectionDto,
  ) {
    this.logAction('updateTaskChecklist');
    return this.inspectionService.updateTaskChecklist(orderId, taskId, dto);
  }

  @Delete('orders/:orderId/tasks/:taskId')
  @ApiOperation({ operationId: 'WorkshopController_deleteTask' })
  @ApiWorkshopDeleteTaskResponses()
  deleteTask(
    @Param('orderId') orderId: string,
    @Param('taskId') taskId: string,
  ) {
    this.logAction('deleteTask');
    return this.taskService.deleteTask(orderId, taskId);
  }

  @Patch('orders/:orderId/tasks/:taskId/line-items')
  @ApiOperation({
    operationId: 'WorkshopController_replaceTaskLineItems',
  })
  @UseGuards(LaborCostRateWriteGuard)
  @DryRunSupported()
  @ApiWorkshopOrderOkResponse()
  replaceTaskLineItems(
    @Param('orderId') orderId: string,
    @Param('taskId') taskId: string,
    @Body() dto: ReplaceWorkshopTaskLineItemsDto,
  ) {
    this.logAction('replaceTaskLineItems');
    return this.taskService.replaceTaskLineItems(orderId, taskId, dto);
  }
}
