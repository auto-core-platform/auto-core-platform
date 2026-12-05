import { Injectable } from '@nestjs/common';
import { PendingActionExecutorService } from '../pending-action-executor/pending-action-executor.service.js';
import { publicAppointmentInputSchema } from '../pending-action-executor/pending-action-executor.public-appointment.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { WorkshopPublicAppointmentSlotService } from '../workshop/workshop-public-appointment-slot.service.js';
import { PUBLIC_API_APPOINTMENT_ACTION } from './mcp-public-api-write.constants.js';
import {
  mapExecutorHooks,
  type McpWriteOptionalHooks,
} from './mcp-write-execution-hooks.js';
import { McpWritePipelineService } from './mcp-write-pipeline.service.js';
import type {
  McpWriteExecution,
  McpWriteToolContext,
} from './mcp-write-pipeline.types.js';
import type { McpWriteDryRunResult } from './mcp-write-dry-run.util.js';
import type { McpWriteToolResult } from './mcp-write-pipeline.types.js';
import { z } from 'zod';

/** Partner request before the server picks bay and end time (ADR-0042 section 4). */
const publicAppointmentRequestSchema = publicAppointmentInputSchema
  .omit({ bay_id: true, scheduled_end_at: true, duration_minutes: true })
  .extend({ duration_minutes: z.number().int().positive().optional() });

/**
 * Entry of the public API into the MCP write pipeline. It is not an MCP tool: it builds a pipeline execution
 * for the public appointment action and runs it with an API key principal, so policy, preview, idempotency
 * receipts, the pending-action queue and audit are the ones of `propose_workshop_booking`.
 */
@Injectable()
export class McpPublicApiWriteService {
  constructor(
    private readonly pipeline: McpWritePipelineService,
    private readonly executors: PendingActionExecutorService,
    private readonly slots: WorkshopPublicAppointmentSlotService,
    private readonly tenantContext: TenantContextService,
  ) {}

  runAppointment(
    input: Record<string, unknown>,
    context: McpWriteToolContext,
  ): Promise<McpWriteToolResult | McpWriteDryRunResult> {
    return this.pipeline.run(this.buildExecution(), input, context);
  }

  private buildExecution(): McpWriteExecution & McpWriteOptionalHooks {
    const executor = this.executors.resolve('workshop.public_appointment');
    return {
      toolName: PUBLIC_API_APPOINTMENT_ACTION,
      policyActionType: executor.actionType,
      buildPolicyContext: (input) => executor.buildPolicyContext(input),
      buildExecutionContext: (input) => executor.buildExecutionContext!(input),
      preview: (input, executionContext) =>
        executor.preview!(input, executionContext),
      ...mapExecutorHooks(executor),
      enrichInput: (input) => this.resolveWindow(input),
      execute: (input, executionContext) =>
        executor.execute(input, executionContext),
      executeOutsideTransaction: false,
      buildResultSummary: (result) => executor.buildResultSummary(result),
      buildLogMetadata: (result) => executor.buildLogMetadata!(result),
    };
  }

  /** Validates the window and picks the first free bay; runs after the replay gate, so a replay never re-checks. */
  private async resolveWindow(input: unknown): Promise<unknown> {
    const request = publicAppointmentRequestSchema.parse(input);
    const tenantId = await this.tenantContext.getTenantId();
    const durationMinutes = await this.slots.resolveDurationMinutes(
      tenantId,
      request.site_id,
      {
        appointmentTypeId: request.appointment_type_id,
        durationMinutes: request.duration_minutes,
      },
    );
    const window = await this.slots.resolveWindow(tenantId, request.site_id, {
      startAt: new Date(request.scheduled_start_at),
      durationMinutes,
    });
    return publicAppointmentInputSchema.parse({
      ...request,
      bay_id: window.bayId,
      duration_minutes: window.durationMinutes,
      scheduled_start_at: window.startAt.toISOString(),
      scheduled_end_at: window.endAt.toISOString(),
    });
  }
}
