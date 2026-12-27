import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AgentPolicyTier,
  AgentProposalStatus,
  WorkshopVoiceNoteDraftStatus,
} from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { AgentProposalService } from '../agent-proposal/agent-proposal.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { MechanicSiteAccessService } from './mechanic-site-access.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertOrderEditable } from '../workshop/workshop-order.helpers.js';
import { assertTaskAccessibleAndNotDone } from './mechanic-task-access.js';
import type { SubmitMechanicFindingDto } from './dto/submit-mechanic-finding.dto.js';
import type { SubmitMechanicFindingResponseDto } from './dto/submit-mechanic-finding.dto.js';
import { MECHANIC_FINDING_ACTION_TYPE } from './mechanic-finding.constants.js';
import { mechanicFindingMediaPurposeFilter } from '../workshop/workshop-media-purpose.helpers.js';
import { fingerprintMcpWriteArgs } from '../mcp/mcp-write-command-idempotency.util.js';

type FindingMediaRef = {
  id: string;
  mime_type: string;
  caption: string | null;
};

type ProposalRow = {
  id: string;
  trace_id: string;
  action_type: string;
  status: AgentProposalStatus;
  createdAt: Date;
};

function toResponse(row: ProposalRow): SubmitMechanicFindingResponseDto {
  return {
    proposalId: row.id,
    traceId: row.trace_id,
    actionType: row.action_type,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
  };
}

function assertReplayCompatible(
  existing: {
    payload_json: unknown;
    preview_json: unknown;
    status: AgentProposalStatus;
  },
  commandId: string,
  expectedFingerprint: string | null,
): void {
  const payload = existing.payload_json as Record<string, unknown> | null;
  const storedCommandId =
    payload && typeof payload.command_id === 'string'
      ? payload.command_id
      : null;
  if (storedCommandId && storedCommandId !== commandId) {
    throw new ConflictException(
      'This command_id was already used for a different mechanic finding',
    );
  }

  const storedFingerprint = readIdempotencyFingerprint(existing.preview_json);
  if (
    expectedFingerprint &&
    storedFingerprint &&
    storedFingerprint !== expectedFingerprint
  ) {
    throw new ConflictException(
      'This command_id was already used with different mechanic finding arguments',
    );
  }

  if (existing.status === AgentProposalStatus.FAILED) {
    throw new ConflictException(
      'A previous mechanic finding with this command_id failed',
    );
  }
}

function buildFindingPayload(input: {
  task: { workshop_order_id: string };
  taskId: string;
  siteId: string;
  mechanicId: string;
  dto: SubmitMechanicFindingDto;
  findingText: string;
  mediaRefs: FindingMediaRef[];
}) {
  const { task, taskId, siteId, mechanicId, dto, findingText, mediaRefs } =
    input;
  return {
    workshop_order_id: task.workshop_order_id,
    workshop_task_id: taskId,
    site_id: siteId,
    command_id: dto.command_id ?? null,
    mechanic_employee_id: mechanicId,
    // Only set when marked, so fingerprints of unmarked findings stay as before.
    ...(dto.safety_defect ? { safety_defect: true } : {}),
    finding: {
      text: findingText,
      text_sha256: createHash('sha256')
        .update(findingText, 'utf8')
        .digest('hex'),
      summary: dto.summary ?? null,
      media: mediaRefs,
      voice_note_draft_id: dto.voice_note_draft_id ?? null,
    },
  };
}

function buildFindingPreview(input: {
  findingText: string;
  mediaCount: number;
  taskId: string;
  orderId: string;
  siteId: string;
  commandId: string | undefined;
  argsFingerprint: string | null;
}) {
  return {
    finding_evidence: {
      text: input.findingText,
      media_count: input.mediaCount,
      task_id: input.taskId,
      order_id: input.orderId,
    },
    would_change: [],
    provisional: true,
    execution_context: { site_id: input.siteId },
    ...(input.commandId
      ? {
          mcp_command_idempotency: {
            command_id: input.commandId,
            args_fingerprint: input.argsFingerprint,
          },
        }
      : {}),
  };
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

function readIdempotencyFingerprint(previewJson: unknown): string | null {
  if (previewJson === null || typeof previewJson !== 'object') {
    return null;
  }
  const preview = previewJson as Record<string, unknown>;
  const idempotency = preview.mcp_command_idempotency;
  if (idempotency === null || typeof idempotency !== 'object') {
    return null;
  }
  const fingerprint = (idempotency as Record<string, unknown>).args_fingerprint;
  return typeof fingerprint === 'string' ? fingerprint : null;
}

@Injectable()
export class MechanicFindingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteAccess: MechanicSiteAccessService,
    private readonly agentProposals: AgentProposalService,
    private readonly realtime: DashboardRealtimeService,
  ) {}

  async submitFinding(
    mechanicId: string,
    taskId: string,
    dto: SubmitMechanicFindingDto,
  ): Promise<SubmitMechanicFindingResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();

    const task = await this.loadAccessibleTask(tenantId, mechanicId, taskId);
    // The site of the order, not the session's active site (AUT-2705, ADR-0022).
    const siteId = task.workshop_order.site_id;

    const findingText = await this.resolveFindingText(
      tenantId,
      taskId,
      mechanicId,
      task.mechanic_notes,
      dto.voice_note_draft_id,
    );

    const mediaRefs = await this.resolveAuthorizedMedia(
      tenantId,
      siteId,
      mechanicId,
      taskId,
      task.workshop_order_id,
      dto.media_ids,
    );

    const traceId = dto.command_id ?? randomUUID();
    const payload = buildFindingPayload({
      task,
      taskId,
      siteId,
      mechanicId,
      dto,
      findingText,
      mediaRefs,
    });

    const argsFingerprint = dto.command_id
      ? fingerprintMcpWriteArgs(MECHANIC_FINDING_ACTION_TYPE, payload)
      : null;

    const existing = await this.findExistingFinding(
      tenantId,
      taskId,
      payload.finding.text_sha256,
      dto.command_id,
      argsFingerprint,
    );
    // AUT-3197: also on a replay, so a resend with the mark (or after a failed first write) records it.
    const recordSafetyDefect = async (
      response: SubmitMechanicFindingResponseDto,
    ) => {
      if (!dto.safety_defect) return;
      await this.recordSafetyDefect({
        tenantId,
        proposalId: response.proposalId,
        orderId: task.workshop_order_id,
        taskId,
        mechanicId,
        findingText,
      });
    };
    if (existing) {
      await recordSafetyDefect(existing);
      if (dto.safety_defect) this.emitTaskUpdated(tenantId, taskId, siteId);
      return existing;
    }

    const preview = buildFindingPreview({
      findingText,
      mediaCount: mediaRefs.length,
      taskId,
      orderId: task.workshop_order_id,
      siteId,
      commandId: dto.command_id,
      argsFingerprint,
    });

    let response: SubmitMechanicFindingResponseDto;
    try {
      const created = await this.agentProposals.persistPendingAction({
        action_type: MECHANIC_FINDING_ACTION_TYPE,
        payload_json: payload,
        preview_json: preview,
        tier: AgentPolicyTier.PROPOSE,
        trace_id: traceId,
        created_by_agent: 'mechanic_tablet',
      });

      response = toResponse({
        id: created.id,
        trace_id: created.trace_id,
        action_type: MECHANIC_FINDING_ACTION_TYPE,
        status: created.status,
        createdAt: new Date(created.created_at),
      });
    } catch (error) {
      if (dto.command_id && isUniqueConstraintError(error)) {
        const replay = await this.findIdempotentProposal(
          tenantId,
          dto.command_id,
          argsFingerprint,
        );
        if (replay) {
          await recordSafetyDefect(replay);
          return replay;
        }
      }
      throw error;
    }

    await recordSafetyDefect(response);
    // Outside the try so an emit error is never mistaken for a persist/unique-constraint error.
    // Payload is type/action/entityId/siteId only: no finding text, no proposal id, no TECH recipients (AUT-2645).
    this.emitTaskUpdated(tenantId, taskId, siteId);
    return response;
  }

  private emitTaskUpdated(tenantId: string, taskId: string, siteId: string) {
    this.realtime.emitEntityUpdated(tenantId, {
      type: 'WORKSHOP_TASK',
      action: 'UPDATED',
      entityId: taskId,
      siteId,
    });
  }

  private async recordSafetyDefect(input: {
    tenantId: string;
    proposalId: string;
    orderId: string;
    taskId: string;
    mechanicId: string;
    findingText: string;
  }): Promise<void> {
    await this.prisma.workshopSafetyDefect.upsert({
      where: {
        tenant_id_proposal_id: {
          tenant_id: input.tenantId,
          proposal_id: input.proposalId,
        },
      },
      create: {
        tenant_id: input.tenantId,
        proposal_id: input.proposalId,
        workshop_order_id: input.orderId,
        workshop_task_id: input.taskId,
        reported_by_employee_id: input.mechanicId,
        finding_text: input.findingText,
      },
      update: {},
    });
  }

  private async findIdempotentProposal(
    tenantId: string,
    commandId: string,
    expectedFingerprint: string | null,
  ): Promise<SubmitMechanicFindingResponseDto | null> {
    const existing = await this.prisma.agentProposal.findFirst({
      where: {
        tenant_id: tenantId,
        trace_id: commandId,
        action_type: MECHANIC_FINDING_ACTION_TYPE,
      },
    });
    if (!existing) {
      return null;
    }

    assertReplayCompatible(existing, commandId, expectedFingerprint);

    return toResponse(existing);
  }

  private async loadAccessibleTask(
    tenantId: string,
    mechanicId: string,
    taskId: string,
  ) {
    const task = await this.prisma.workshopTask.findFirst({
      where: { id: taskId, tenant_id: tenantId },
      select: {
        id: true,
        status: true,
        bay_id: true,
        mechanic_id: true,
        mechanic_notes: true,
        workshop_order_id: true,
        workshop_order: {
          select: {
            id: true,
            site_id: true,
            status: true,
            purpose: true,
            mechanic_id: true,
            bay_id: true,
          },
        },
      },
    });

    assertTaskAccessibleAndNotDone(
      task,
      taskId,
      mechanicId,
      await this.siteAccess.memberSiteIds(),
    );

    assertOrderEditable(task.workshop_order);
    return task;
  }

  private async findExistingFinding(
    tenantId: string,
    taskId: string,
    textSha256: string,
    commandId: string | undefined,
    argsFingerprint: string | null,
  ): Promise<SubmitMechanicFindingResponseDto | null> {
    const replay = commandId
      ? await this.findIdempotentProposal(tenantId, commandId, argsFingerprint)
      : null;
    if (replay) {
      return replay;
    }
    const open = await this.findOpenDuplicate(tenantId, taskId, textSha256);
    return open ? toResponse(open) : null;
  }

  /** Same finding text for the same task while a proposal is still open: reuse it. */
  private async findOpenDuplicate(
    tenantId: string,
    taskId: string,
    textSha256: string,
  ): Promise<ProposalRow | null> {
    return this.prisma.agentProposal.findFirst({
      where: {
        tenant_id: tenantId,
        action_type: MECHANIC_FINDING_ACTION_TYPE,
        status: AgentProposalStatus.PENDING,
        AND: [
          { payload_json: { path: ['workshop_task_id'], equals: taskId } },
          {
            payload_json: {
              path: ['finding', 'text_sha256'],
              equals: textSha256,
            },
          },
        ],
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  private async resolveFindingText(
    tenantId: string,
    taskId: string,
    mechanicId: string,
    mechanicNotes: string | null,
    voiceNoteDraftId?: string,
  ): Promise<string> {
    if (voiceNoteDraftId) {
      const draft = await this.prisma.workshopVoiceNoteDraft.findFirst({
        where: {
          id: voiceNoteDraftId,
          tenant_id: tenantId,
          workshop_task_id: taskId,
          mechanic_employee_id: mechanicId,
        },
        select: { status: true, translated_text: true },
      });
      if (!draft) {
        throw new NotFoundException('Voice note draft not found for this task');
      }
      if (draft.status !== WorkshopVoiceNoteDraftStatus.ACCEPTED) {
        throw new UnprocessableEntityException(
          'Voice note draft must be accepted before submitting a finding',
        );
      }
      const accepted = draft.translated_text?.trim() ?? '';
      if (!accepted) {
        throw new UnprocessableEntityException(
          'Accepted voice note draft has no text',
        );
      }
    }

    const notes = mechanicNotes?.trim() ?? '';
    if (!notes) {
      throw new UnprocessableEntityException(
        'Save diagnostic notes before submitting a finding to the advisor',
      );
    }

    return notes;
  }

  private async resolveAuthorizedMedia(
    tenantId: string,
    siteId: string,
    mechanicId: string,
    taskId: string,
    orderId: string,
    requestedMediaIds: string[] | undefined,
  ): Promise<FindingMediaRef[]> {
    const authorizedRows = await this.prisma.workshopMedia.findMany({
      where: {
        tenant_id: tenantId,
        workshop_task_id: taskId,
        workshop_order_id: orderId,
        uploaded_by_employee_id: mechanicId,
        purpose: mechanicFindingMediaPurposeFilter(),
        workshop_order: { site_id: siteId },
      },
      select: {
        id: true,
        mime_type: true,
        caption: true,
      },
    });

    const authorizedById = new Map(
      authorizedRows.map((row) => [row.id, row] as const),
    );

    const uniqueRequested = [...new Set(requestedMediaIds ?? [])];
    for (const mediaId of uniqueRequested) {
      if (!authorizedById.has(mediaId)) {
        throw new UnprocessableEntityException(
          'One or more media items are not authorized for this task',
        );
      }
    }

    // Missing list: all authorized task media. Explicit list (also empty): exactly those.
    const includeIds =
      requestedMediaIds === undefined
        ? authorizedRows.map((row) => row.id)
        : uniqueRequested;

    return includeIds
      .map((id) => authorizedById.get(id))
      .filter(
        (row): row is (typeof authorizedRows)[number] => row !== undefined,
      )
      .map((row) => ({
        id: row.id,
        mime_type: row.mime_type,
        caption: row.caption,
      }));
  }
}
