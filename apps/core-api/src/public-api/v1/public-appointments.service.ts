import {
  BadRequestException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { isUUID } from 'class-validator';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import type { WouldChangeItem } from '../../dry-run/dry-run.types.js';
import { apiKeyAgentId } from '../../mcp/mcp-public-api-write.constants.js';
import { McpPublicApiWriteService } from '../../mcp/mcp-public-api-write.service.js';
import type { McpWriteDryRunResult } from '../../mcp/mcp-write-dry-run.util.js';
import type { McpWriteToolResult } from '../../mcp/mcp-write-pipeline.types.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { WorkshopPublicAppointmentSlotService } from '../../workshop/workshop-public-appointment-slot.service.js';
import type {
  CreatePublicAppointmentDto,
  PublicAppointmentDryRunResultDto,
  PublicAppointmentRequestResultDto,
  PublicAppointmentSlotsDto,
  PublicAppointmentSlotsQueryDto,
} from './dto/public-appointments.dto.js';

export const PUBLIC_API_SITE_INVALID = 'PUBLIC_API_SITE_INVALID';
export const IDEMPOTENCY_KEY_REQUIRED = 'IDEMPOTENCY_KEY_REQUIRED';

/** What a partner may see of a change: entity, op and provisional flag, never the row id. */
const WOULD_CHANGE: Pick<WouldChangeItem, 'entity' | 'op' | 'provisional'>[] = [
  { entity: 'Customer', op: 'create', provisional: true },
  { entity: 'Vehicle', op: 'create', provisional: true },
  { entity: 'WorkshopOrder', op: 'create', provisional: true },
];

type ProposedWindow = { start: string | null; end: string | null };

function readWindow(value: unknown): ProposedWindow {
  const record =
    value && typeof value === 'object'
      ? (value as Record<string, unknown>)
      : {};
  const text = (field: string): string | null =>
    typeof record[field] === 'string' ? record[field] : null;
  return {
    start: text('scheduled_start_at'),
    end: text('scheduled_end_at'),
  };
}

/**
 * Public appointment routes (ADR-0042 sections 4 to 7). Every call runs through the MCP write pipeline:
 * this service validates the transport (site, `Idempotency-Key`), maps the request to the pipeline input and
 * projects the pipeline result to the fixed partner shape. It writes nothing itself.
 */
@Injectable()
export class PublicAppointmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly pipeline: McpPublicApiWriteService,
    private readonly slots: WorkshopPublicAppointmentSlotService,
  ) {}

  async request(
    apiKeyId: string,
    dto: CreatePublicAppointmentDto,
    options: { dryRun: boolean; idempotencyKey: string | undefined },
  ): Promise<
    PublicAppointmentRequestResultDto | PublicAppointmentDryRunResultDto
  > {
    await this.assertActiveSite(dto.site_id);
    const commandId = options.idempotencyKey?.trim();
    if (!options.dryRun && (!commandId || !isUUID(commandId))) {
      throw new BadRequestException({
        code: IDEMPOTENCY_KEY_REQUIRED,
        message: `${IDEMPOTENCY_KEY_REQUIRED}: Send the Idempotency-Key header with a UUID.`,
      });
    }
    const input: Record<string, unknown> = {
      site_id: dto.site_id,
      appointment_type_id: dto.appointment_type_id,
      duration_minutes: dto.duration_minutes,
      scheduled_start_at: dto.scheduled_start_at,
      customer: { ...dto.customer },
      vehicle: { ...dto.vehicle },
      reported_issue: dto.reported_issue,
      ...(options.dryRun ? { dry_run: true } : { command_id: commandId }),
    };
    const result = await this.pipeline.runAppointment(input, {
      agentId: apiKeyAgentId(apiKeyId),
      apiKeyId,
      siteId: dto.site_id,
    });
    return 'dry_run' in result
      ? this.projectDryRun(result)
      : this.projectLive(result, commandId as string);
  }

  async listSlots(
    query: PublicAppointmentSlotsQueryDto,
  ): Promise<PublicAppointmentSlotsDto> {
    await this.assertActiveSite(query.site_id);
    const tenantId = await this.tenantContext.getTenantId();
    const durationMinutes = await this.slots.resolveDurationMinutes(
      tenantId,
      query.site_id,
      {
        appointmentTypeId: query.appointment_type_id,
        durationMinutes: query.duration_minutes,
      },
    );
    const found = await this.slots.listSlots(tenantId, query.site_id, {
      from: query.from,
      to: query.to,
      durationMinutes,
    });
    // One entry per start: the partner never sees which bay a slot belongs to.
    const seen = new Set<number>();
    const slots = found.slots
      .filter((slot) => {
        const key = slot.startAt.getTime();
        if (seen.has(key)) {
          return false;
        }
        seen.add(key);
        return true;
      })
      .map((slot) => ({
        start_at: slot.startAt.toISOString(),
        end_at: slot.endAt.toISOString(),
      }));
    return {
      timezone: found.timezone,
      slot_minutes: found.slotMinutes,
      duration_minutes: durationMinutes,
      slots,
    };
  }

  /** ADR-0042 section 7 step 7a: a missing, malformed or inactive site fails before any pipeline work. */
  private async assertActiveSite(siteId: string): Promise<void> {
    if (!isUUID(siteId)) {
      throw this.siteInvalid();
    }
    const tenantId = await this.tenantContext.getTenantId();
    const site = await this.prisma.site.findFirst({
      where: { id: siteId, tenant_id: tenantId, is_active: true },
      select: { id: true },
    });
    if (!site) {
      throw this.siteInvalid();
    }
  }

  private siteInvalid(): UnprocessableEntityException {
    return new UnprocessableEntityException({
      code: PUBLIC_API_SITE_INVALID,
      message: `${PUBLIC_API_SITE_INVALID}: site_id must name an active site.`,
    });
  }

  private projectLive(
    result: McpWriteToolResult,
    commandId: string,
  ): PublicAppointmentRequestResultDto {
    const proposal = result.proposal as { payload?: unknown } | undefined;
    const window = readWindow(proposal?.payload);
    return {
      status: 'needs_approval',
      pending_action_id: result.pending_action_id as string,
      command_id: commandId,
      scheduled_start_at: window.start as string,
      scheduled_end_at: window.end as string,
      would_change: WOULD_CHANGE.map((item) => ({ ...item })),
      ...(result.trace_id ? { trace_id: result.trace_id } : {}),
      ...(result.replayed ? { replayed: true } : {}),
    };
  }

  private projectDryRun(
    result: McpWriteDryRunResult,
  ): PublicAppointmentDryRunResultDto {
    const preview = result.preview as { proposed?: unknown } | null;
    const window = readWindow(preview?.proposed);
    return {
      dry_run: true,
      tier: result.tier,
      scheduled_start_at: window.start,
      scheduled_end_at: window.end,
      would_change: preview ? WOULD_CHANGE.map((item) => ({ ...item })) : [],
      ...(result.trace_id ? { trace_id: result.trace_id } : {}),
    };
  }
}
