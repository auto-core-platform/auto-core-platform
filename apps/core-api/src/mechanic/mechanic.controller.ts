import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadGatewayResponse,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { MechanicQueueResponseDto } from './dto/mechanic-queue-item.dto.js';
import { MechanicTaskDetailDto } from './dto/mechanic-task-detail.dto.js';
import {
  PauseTaskDto,
  StartTaskDto,
  SwitchTaskDto,
  UndoTaskActionDto,
} from './dto/task-execution.dto.js';
import {
  SaveDiagnosticsDto,
  SaveDiagnosticsResponseDto,
} from './dto/save-diagnostics.dto.js';
import {
  MechanicPartSuggestionListDto,
  RequestPartDto,
  RequestPartResponseDto,
} from './dto/request-part.dto.js';
import {
  CreateMediaDto,
  MechanicTaskMediaListDto,
  MediaUploadPolicyDto,
  RequestMediaUploadDto,
  WorkshopMediaDto,
} from './dto/media.dto.js';
import {
  MAX_VOICE_NOTE_BYTES,
  VoiceNoteDraftResponseDto,
} from './dto/voice-note.dto.js';
import { MechanicExecutionService } from './mechanic-execution.service.js';
import { MechanicIdentityService } from './mechanic-identity.service.js';
import { MechanicPartHandoverService } from './mechanic-part-handover.service.js';
import { MechanicMediaService } from './mechanic-media.service.js';
import { MechanicVehicleFileDto } from './dto/mechanic-vehicle-file.dto.js';
import { MechanicVehicleFileService } from './mechanic-vehicle-file.service.js';
import { MechanicCheckInResponseDto } from './dto/mechanic-check-in.dto.js';
import { MechanicCheckInService } from './mechanic-check-in.service.js';
import { MechanicVoiceNoteService } from './mechanic-voice-note.service.js';
import { MechanicFindingService } from './mechanic-finding.service.js';
import { MechanicPartSuggestionService } from './mechanic-part-suggestion.service.js';
import {
  SubmitMechanicFindingDto,
  SubmitMechanicFindingResponseDto,
} from './dto/submit-mechanic-finding.dto.js';
import { WorkshopInspectionService } from '../workshop/workshop-inspection.service.js';
import { UpdateWorkshopInspectionDto } from '../workshop/dto/update-workshop-inspection.dto.js';
import { WorkshopInspectionResponseDto } from '../workshop/dto/workshop-inspection-response.dto.js';

@ApiTags('mechanic')
@UseGuards(PermissionGuard)
@Controller('mechanic')
export class MechanicController {
  constructor(
    private readonly identity: MechanicIdentityService,
    private readonly execution: MechanicExecutionService,
    private readonly media: MechanicMediaService,
    private readonly voiceNotes: MechanicVoiceNoteService,
    private readonly inspections: WorkshopInspectionService,
    private readonly findings: MechanicFindingService,
    private readonly partHandover: MechanicPartHandoverService,
    private readonly partSuggestions: MechanicPartSuggestionService,
    private readonly vehicleFiles: MechanicVehicleFileService,
    private readonly checkIns: MechanicCheckInService,
  ) {}

  /**
   * Returns the active task queue for the authenticated mechanic, plus the planned
   * orders and today's completed tasks (AUT-3205).
   *
   * The mechanic identity is resolved server-side from the authenticated
   * user session — no mechanicId is accepted from the client (ADR-0014 §1).
   *
   * Requires TECH tenant-member role with a linked MECHANIC employee profile.
   */
  @Get('queue')
  @ApiOkResponse({ type: MechanicQueueResponseDto })
  async getQueue(): Promise<MechanicQueueResponseDto> {
    const mechanicId = await this.identity.resolveMechanic();
    const data = await this.execution.getMechanicQueue(mechanicId);
    const overview = await this.execution.getMechanicDayOverview(
      mechanicId,
      data,
    );
    return { data, ...overview };
  }

  /**
   * Returns the restricted task-detail projection for a single task.
   *
   * Access is denied when the task is not assigned to the authenticated mechanic.
   *
   * Requires TECH tenant-member role with a linked MECHANIC employee profile.
   */
  @Get('tasks/:taskId')
  @ApiOkResponse({ type: MechanicTaskDetailDto })
  async getTaskDetail(
    @Param('taskId', ResourceIdPipe) taskId: string,
  ): Promise<MechanicTaskDetailDto> {
    const mechanicId = await this.identity.resolveMechanic();
    return this.execution.getMechanicTaskDetail(mechanicId, taskId);
  }

  @Get('tasks/:taskId/vehicle-file')
  @ApiOperation({
    summary:
      'Technical data and last visits of the task vehicle (no prices or contacts)',
  })
  @ApiOkResponse({ type: MechanicVehicleFileDto })
  async getTaskVehicleFile(
    @Param('taskId', ResourceIdPipe) taskId: string,
  ): Promise<MechanicVehicleFileDto> {
    const mechanicId = await this.identity.resolveMechanic();
    return this.vehicleFiles.getVehicleFile(mechanicId, taskId);
  }

  @Get('tasks/:taskId/check-in')
  @ApiOperation({
    summary:
      'Vehicle state recorded at check-in (no signature or customer data)',
  })
  @ApiOkResponse({ type: MechanicCheckInResponseDto })
  async getTaskCheckIn(
    @Param('taskId', ResourceIdPipe) taskId: string,
  ): Promise<MechanicCheckInResponseDto> {
    const mechanicId = await this.identity.resolveMechanic();
    return this.checkIns.getCheckIn(mechanicId, taskId);
  }

  @Get('tasks/:taskId/checklist')
  @ApiOkResponse({ type: WorkshopInspectionResponseDto })
  async getTaskChecklist(@Param('taskId', ResourceIdPipe) taskId: string) {
    const mechanicId = await this.identity.resolveMechanic();
    const { orderId, siteId } = await this.execution.getMechanicTaskScope(
      mechanicId,
      taskId,
    );
    return this.inspections.getTaskChecklistForMechanic(
      orderId,
      taskId,
      siteId,
    );
  }

  @Post('tasks/:taskId/checklist')
  @ApiOkResponse({ type: WorkshopInspectionResponseDto })
  @HttpCode(200)
  async addTaskChecklist(@Param('taskId', ResourceIdPipe) taskId: string) {
    const mechanicId = await this.identity.resolveMechanic();
    const { orderId, siteId } = await this.execution.getMechanicTaskScope(
      mechanicId,
      taskId,
    );
    return this.inspections.addTaskChecklistForMechanic(
      orderId,
      taskId,
      siteId,
    );
  }

  @Patch('tasks/:taskId/checklist')
  @ApiOkResponse({ type: WorkshopInspectionResponseDto })
  async updateTaskChecklist(
    @Param('taskId', ResourceIdPipe) taskId: string,
    @Body() dto: UpdateWorkshopInspectionDto,
  ) {
    const mechanicId = await this.identity.resolveMechanic();
    const { orderId, siteId } = await this.execution.getMechanicTaskScope(
      mechanicId,
      taskId,
    );
    return this.inspections.updateTaskChecklistForMechanic(
      orderId,
      taskId,
      dto,
      siteId,
    );
  }

  /**
   * Punch in: creates a LaborEntry and transitions the task to IN_PROGRESS.
   *
   * Returns 409 if the mechanic already has an open LaborEntry.
   * ADR-0014 §4.2
   */
  @Post('tasks/:taskId/start')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Start a task (punch in)' })
  @ApiBody({ type: StartTaskDto, required: false })
  @ApiOkResponse({ type: MechanicTaskDetailDto })
  async startTask(
    @Param('taskId', ResourceIdPipe) taskId: string,
    @Body() dto: StartTaskDto | undefined,
  ): Promise<MechanicTaskDetailDto> {
    const mechanicId = await this.identity.resolveMechanic();
    return this.execution.startTask(mechanicId, taskId, dto?.clockIn === true);
  }

  /**
   * Switch task: atomically closes the current open labor entry, transitions
   * the previous task, opens a new labor entry, and moves the target task
   * to IN_PROGRESS.
   *
   * Returns 409 if the mechanic has no open labor entry to switch from.
   * ADR-0014 §4.2.1
   */
  @Post('tasks/:taskId/switch')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Switch to a different task' })
  @ApiBody({ type: SwitchTaskDto })
  @ApiOkResponse({ type: MechanicTaskDetailDto })
  async switchTask(
    @Param('taskId', ResourceIdPipe) taskId: string,
    @Body() dto: SwitchTaskDto,
  ): Promise<MechanicTaskDetailDto> {
    const mechanicId = await this.identity.resolveMechanic();
    return this.execution.switchTask(mechanicId, taskId, dto);
  }

  /**
   * Takes back the last start (or switch) or completion within a few seconds.
   *
   * Returns 409 when too late, when the order is invoiced or the customer was
   * informed, or when the task changed in between.
   */
  @Post('tasks/:taskId/undo')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Undo the last start or completion of a task' })
  @ApiBody({ type: UndoTaskActionDto })
  @ApiOkResponse({ type: MechanicTaskDetailDto })
  async undoTaskAction(
    @Param('taskId', ResourceIdPipe) taskId: string,
    @Body() dto: UndoTaskActionDto,
  ): Promise<MechanicTaskDetailDto> {
    const mechanicId = await this.identity.resolveMechanic();
    return this.execution.undoTaskAction(mechanicId, taskId, dto.action);
  }

  /**
   * Pause: closes the active LaborEntry and transitions the task status
   * based on the supplied pause reason.
   *
   * Returns 409 if there is no open labor entry for this task.
   * ADR-0014 §4.3
   */
  @Post('tasks/:taskId/pause')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Pause the active task' })
  @ApiBody({ type: PauseTaskDto })
  @ApiOkResponse({ type: MechanicTaskDetailDto })
  async pauseTask(
    @Param('taskId', ResourceIdPipe) taskId: string,
    @Body() dto: PauseTaskDto,
  ): Promise<MechanicTaskDetailDto> {
    const mechanicId = await this.identity.resolveMechanic();
    return this.execution.pauseTask(mechanicId, taskId, dto);
  }

  /**
   * Complete task: closes any active LaborEntry, transitions the task to
   * DONE, and completes the parent order when all tasks are done.
   *
   * ADR-0014 §4.4
   */
  @Post('tasks/:taskId/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Complete the task' })
  @ApiOkResponse({ type: MechanicTaskDetailDto })
  async completeTask(
    @Param('taskId', ResourceIdPipe) taskId: string,
  ): Promise<MechanicTaskDetailDto> {
    const mechanicId = await this.identity.resolveMechanic();
    return this.execution.completeTask(mechanicId, taskId);
  }

  /**
   * Debounced auto-save for mechanic notes and inspection checklist values.
   *
   * All payload fields are optional; the client sends whatever changed since
   * the last debounce interval (ADR-0014 §5.1, ADR-0006).
   */
  @Patch('tasks/:taskId/diagnostics')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Debounced auto-save of mechanic notes and checklist values',
  })
  @ApiBody({ type: SaveDiagnosticsDto })
  @ApiOkResponse({ type: SaveDiagnosticsResponseDto })
  async saveDiagnostics(
    @Param('taskId', ResourceIdPipe) taskId: string,
    @Body() dto: SaveDiagnosticsDto,
  ): Promise<SaveDiagnosticsResponseDto> {
    const mechanicId = await this.identity.resolveMechanic();
    return this.execution.saveDiagnostics(mechanicId, taskId, dto);
  }

  /**
   * Add a part request to the task.
   *
   * Creates a new `WorkshopTaskLineItem` (type=PART) with
   * `part_execution_status=PENDING_PICK`.  Stock is NOT deducted.
   * ADR-0014 §6.1
   */
  @Post('tasks/:taskId/findings')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Submit accepted diagnostic notes and media to the service advisor as a structured finding',
  })
  @ApiBody({ type: SubmitMechanicFindingDto })
  @ApiCreatedResponse({ type: SubmitMechanicFindingResponseDto })
  async submitFinding(
    @Param('taskId', ResourceIdPipe) taskId: string,
    @Body() dto: SubmitMechanicFindingDto,
  ): Promise<SubmitMechanicFindingResponseDto> {
    const mechanicId = await this.identity.resolveMechanic();
    return this.findings.submitFinding(mechanicId, taskId, dto);
  }

  @Get('tasks/:taskId/part-suggestions')
  @ApiOperation({
    summary:
      'Catalog suggestions for a part request (tenant and site scoped, no prices)',
  })
  @ApiQuery({ name: 'q', required: true, type: String })
  @ApiOkResponse({ type: MechanicPartSuggestionListDto })
  async suggestParts(
    @Param('taskId', ResourceIdPipe) taskId: string,
    @Query('q') q: string | string[] | undefined,
  ): Promise<MechanicPartSuggestionListDto> {
    const mechanicId = await this.identity.resolveMechanic();
    const data = await this.partSuggestions.search(
      mechanicId,
      taskId,
      (Array.isArray(q) ? q[0] : q) ?? '',
    );
    return { data };
  }

  @Post('tasks/:taskId/parts')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Request a part (marks PENDING_PICK, no stock deduction)',
  })
  @ApiBody({ type: RequestPartDto })
  @ApiCreatedResponse({ type: RequestPartResponseDto })
  async requestPart(
    @Param('taskId', ResourceIdPipe) taskId: string,
    @Body() dto: RequestPartDto,
  ): Promise<RequestPartResponseDto> {
    const mechanicId = await this.identity.resolveMechanic();
    return this.execution.requestPart(mechanicId, taskId, dto);
  }

  @Post('tasks/:taskId/parts/:lineItemId/receive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Confirm receipt of staged parts of a line (books them out of the job tote)',
  })
  @ApiOkResponse({ type: MechanicTaskDetailDto })
  async receivePart(
    @Param('taskId', ResourceIdPipe) taskId: string,
    @Param('lineItemId', ResourceIdPipe) lineItemId: string,
  ): Promise<MechanicTaskDetailDto> {
    const mechanicId = await this.identity.resolveMechanic();
    await this.partHandover.receiveStagedPart(mechanicId, taskId, lineItemId);
    return this.execution.getMechanicTaskDetail(mechanicId, taskId);
  }

  @Post('tasks/:taskId/parts-receive-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Confirm receipt of all staged parts of the task (books them out of the job tote)',
  })
  @ApiOkResponse({ type: MechanicTaskDetailDto })
  async receiveAllParts(
    @Param('taskId', ResourceIdPipe) taskId: string,
  ): Promise<MechanicTaskDetailDto> {
    const mechanicId = await this.identity.resolveMechanic();
    await this.partHandover.receiveAllStagedParts(mechanicId, taskId);
    return this.execution.getMechanicTaskDetail(mechanicId, taskId);
  }

  @Post('tasks/:taskId/parts/:lineItemId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Cancel an open free-text part request of the task',
  })
  @ApiOkResponse({ type: MechanicTaskDetailDto })
  async cancelPartRequest(
    @Param('taskId', ResourceIdPipe) taskId: string,
    @Param('lineItemId', ResourceIdPipe) lineItemId: string,
  ): Promise<MechanicTaskDetailDto> {
    const mechanicId = await this.identity.resolveMechanic();
    await this.partHandover.cancelPartRequest(mechanicId, taskId, lineItemId);
    return this.execution.getMechanicTaskDetail(mechanicId, taskId);
  }

  /**
   * Create a presigned POST upload policy for direct-to-storage file upload.
   *
   * The client uses the returned policy to upload the file directly to cloud
   * storage without routing the binary through the backend.
   * After upload, the client must call `POST /media` to persist metadata.
   * ADR-0014 §7.1
   */
  @Post('tasks/:taskId/media/uploads')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Generate presigned POST upload policy for direct-to-storage upload',
  })
  @ApiBody({ type: RequestMediaUploadDto })
  @ApiCreatedResponse({ type: MediaUploadPolicyDto })
  async createMediaUploadPolicy(
    @Param('taskId', ResourceIdPipe) taskId: string,
    @Body() dto: RequestMediaUploadDto,
  ): Promise<MediaUploadPolicyDto> {
    const mechanicId = await this.identity.resolveMechanic();
    return this.media.createMediaUploadPolicy(mechanicId, taskId, dto);
  }

  /**
   * Persist media metadata after a successful direct upload.
   *
   * Media metadata is stored only after the upload completes successfully.
   * File blobs are never written to Postgres (ADR-0014 §7.2).
   */
  @Post('tasks/:taskId/media')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Persist uploaded media metadata' })
  @ApiBody({ type: CreateMediaDto })
  @ApiCreatedResponse({ type: WorkshopMediaDto })
  async saveMediaMetadata(
    @Param('taskId', ResourceIdPipe) taskId: string,
    @Body() dto: CreateMediaDto,
  ): Promise<WorkshopMediaDto> {
    const mechanicId = await this.identity.resolveMechanic();
    return this.media.saveMediaMetadata(mechanicId, taskId, dto);
  }

  @Get('tasks/:taskId/media')
  @ApiOperation({
    summary: 'Photos and videos of the task with short-lived read URLs',
  })
  @ApiOkResponse({ type: MechanicTaskMediaListDto })
  async listTaskMedia(
    @Param('taskId', ResourceIdPipe) taskId: string,
  ): Promise<MechanicTaskMediaListDto> {
    const mechanicId = await this.identity.resolveMechanic();
    return { data: await this.media.listTaskMedia(mechanicId, taskId) };
  }

  @Delete('tasks/:taskId/media/:mediaId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove a task photo that was not sent yet' })
  @ApiNoContentResponse()
  async removeTaskMedia(
    @Param('taskId', ResourceIdPipe) taskId: string,
    @Param('mediaId', ResourceIdPipe) mediaId: string,
  ): Promise<void> {
    const mechanicId = await this.identity.resolveMechanic();
    await this.media.removeTaskMedia(mechanicId, taskId, mediaId);
  }

  /**
   * Upload a mechanic voice-note recording and receive a translated diagnostic
   * draft.
   *
   * Accepts a completed `MediaRecorder` blob as `multipart/form-data` with the
   * audio binary in a field named `audio` (ADR-0014 §5.3 phase-one contract).
   *
   * The returned draft is persisted as `PENDING` and is **not** appended to
   * `mechanic_notes` automatically.
   * The mechanic must review it and submit it via
   * `PATCH /api/mechanic/tasks/:taskId/diagnostics`.
   *
   * Returns 422 for:
   *   - Unsupported MIME type
   *   - File exceeds 25 MiB
   *   - Recording duration exceeds 5 minutes
   *   - Empty or silent audio (no speech detected)
   *
   * Returns 503 when Google voice translation is not configured or 502 when the
   * upstream provider returns an error.
   *
   * ADR-0014 §5.3
   */
  @Post('tasks/:taskId/voice-notes')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(
    FileInterceptor('audio', { limits: { fileSize: MAX_VOICE_NOTE_BYTES } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Upload voice note and receive a translated diagnostic draft',
    description:
      'Accepts a completed audio recording as `multipart/form-data`. ' +
      'Returns a translated diagnostic-note draft persisted as PENDING. ' +
      'The mechanic must accept it via PATCH /diagnostics to apply it to notes.',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['audio'],
      properties: {
        audio: {
          type: 'string',
          format: 'binary',
          description:
            'Audio file (WebM, MP3, MP4, OGG, WAV, FLAC, M4A, etc.). Max 25 MiB.',
        },
      },
    },
  })
  @ApiCreatedResponse({
    type: VoiceNoteDraftResponseDto,
    description: 'Translated diagnostic-note draft ready for mechanic review.',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'Unsupported MIME type, file too large, duration exceeds limit, or silent/empty audio.',
  })
  @ApiTooManyRequestsResponse({
    description:
      'Per-mechanic rate limit exceeded. Retry after the indicated window elapses. ' +
      'Limit is configured via VOICE_NOTE_RATE_LIMIT_MAX and VOICE_NOTE_RATE_LIMIT_TTL_SECONDS.',
  })
  @ApiBadGatewayResponse({
    description: 'Upstream voice-translation provider failed.',
  })
  @ApiServiceUnavailableResponse({
    description: 'Voice translation provider is not configured.',
  })
  async uploadVoiceNote(
    @Param('taskId', ResourceIdPipe) taskId: string,
    @UploadedFile() file: Express.Multer.File,
  ): Promise<VoiceNoteDraftResponseDto> {
    const mechanicId = await this.identity.resolveMechanic();
    return this.voiceNotes.uploadVoiceNote(mechanicId, taskId, file);
  }
}
