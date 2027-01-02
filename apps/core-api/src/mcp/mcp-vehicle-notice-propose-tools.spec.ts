import { describe, expect, it, vi } from 'vitest';
import { AgentPolicyTier } from '@prisma/client';
import { mcpToolOutputSchemas } from './mcp-tool-output-schemas.registry.js';
import { MCP_REGISTERED_TOOL_INPUT_SCHEMAS } from './mcp-server.factory.js';
import { MCP_TOOL_DESCRIPTIONS } from './mcp-tool-descriptions.js';
import { MCP_WRITE_POLICY_ACTION_TYPES_AUT598 } from './mcp-write-policy-action-types.aut598.js';
import './mcp.constants.js';
import { MCP_WRITE_TIER_PROPOSE_CLAMP_TOOLS } from './mcp-write-tier-clamp.js';
import { effectiveMcpWriteTier } from './mcp-write-tier.util.js';
import { resolveMcpWriteToolPendingActionType } from '../pending-action-executor/pending-action-executor.mcp-write-tool-map.js';
import { vehicleNoticeCreateExecutor } from '../pending-action-executor/pending-action-executor.vehicle-notice.js';

const VEHICLE_ID = '00000000-0000-4000-8000-000000000020';
const TOOL = 'propose_vehicle_notice_create';

type SafeParse = { safeParse: (value: unknown) => { success: boolean } };

function inputSchema(): SafeParse {
  return MCP_REGISTERED_TOOL_INPUT_SCHEMAS[TOOL] as SafeParse;
}

describe('MCP vehicle notice proposal tool (AUT-642)', () => {
  it('accepts REMARK and WARNING and rejects other types and extra keys', () => {
    const schema = inputSchema();
    expect(
      schema.safeParse({ vehicle_id: VEHICLE_ID, type: 'REMARK', title: 'a' })
        .success,
    ).toBe(true);
    expect(
      schema.safeParse({
        vehicle_id: VEHICLE_ID,
        type: 'WARNING',
        title: 'a',
        body: 'detail',
      }).success,
    ).toBe(true);
    for (const type of ['RECALL', 'CAMPAIGN', 'SERVICE_DUE']) {
      expect(
        schema.safeParse({ vehicle_id: VEHICLE_ID, type, title: 'a' }).success,
      ).toBe(false);
    }
    expect(
      schema.safeParse({
        vehicle_id: VEHICLE_ID,
        type: 'REMARK',
        title: 'a',
        status: 'DONE',
      }).success,
    ).toBe(false);
  });

  it('enforces the title and body limits', () => {
    const schema = inputSchema();
    const base = { vehicle_id: VEHICLE_ID, type: 'REMARK' };
    expect(schema.safeParse({ ...base, title: 'x'.repeat(256) }).success).toBe(
      false,
    );
    expect(schema.safeParse({ ...base, title: '' }).success).toBe(false);
    expect(
      schema.safeParse({ ...base, title: 'a', body: 'x'.repeat(4001) }).success,
    ).toBe(false);
    expect(
      schema.safeParse({ ...base, title: 'a', body: 'x'.repeat(4000) }).success,
    ).toBe(true);
    expect(
      schema.safeParse({ type: 'REMARK', title: 'a', vehicle_id: 'nope' })
        .success,
    ).toBe(false);
  });

  it('keeps the tool at PROPOSE and never at AUTO', () => {
    expect(MCP_WRITE_TIER_PROPOSE_CLAMP_TOOLS.has(TOOL)).toBe(true);
    expect(effectiveMcpWriteTier(TOOL, AgentPolicyTier.AUTO)).toBe(
      AgentPolicyTier.PROPOSE,
    );
    expect(effectiveMcpWriteTier(TOOL, AgentPolicyTier.HUMAN_ONLY)).toBe(
      AgentPolicyTier.HUMAN_ONLY,
    );
  });

  it('maps the tool to the vehicle_notice.create action type', () => {
    expect(MCP_WRITE_POLICY_ACTION_TYPES_AUT598).toMatchObject({
      [TOOL]: 'vehicle_notice.create',
    });
    expect(resolveMcpWriteToolPendingActionType(TOOL)).toBe(
      'vehicle_notice.create',
    );
    expect(MCP_TOOL_DESCRIPTIONS[TOOL]).toContain('| DE:');
  });

  it('publishes an output schema for a needs_approval result', () => {
    const result = {
      tool: TOOL,
      tier: 'PROPOSE',
      status: 'needs_approval',
      would_change: [],
      pending_action_id: '00000000-0000-4000-8000-000000000050',
      trace_id: 'trace-1',
      proposal: {
        payload: {},
        would_change: [],
        preview: {},
        provisional: true,
      },
    };
    expect(mcpToolOutputSchemas[TOOL].safeParse(result).success).toBe(true);
  });

  describe('executor', () => {
    function build(vehicleExists: boolean, role: string | undefined) {
      const create = vi.fn().mockResolvedValue({ id: 'notice-1' });
      const prisma = {
        vehicle: {
          findFirst: vi
            .fn()
            .mockResolvedValue(vehicleExists ? { id: VEHICLE_ID } : null),
        },
        vehicleNotice: { create },
        $transaction: vi.fn(async (work: (tx: unknown) => Promise<unknown>) =>
          work({
            vehicleNotice: {
              create: vi.fn().mockResolvedValue({
                id: 'notice-1',
                vehicle_id: VEHICLE_ID,
                type: 'REMARK',
                status: 'OPEN',
                title: 'Hinweis',
                body: null,
                source: 'MANUAL',
                due_date: null,
                due_mileage: null,
                external_ref: null,
                resolved_at: null,
                resolved_workshop_order: null,
              }),
            },
            auditLog: { create: vi.fn().mockResolvedValue({}) },
          }),
        ),
      };
      const tenantContext = {
        getTenantId: vi.fn().mockResolvedValue('tenant-1'),
        getAuthenticatedUser: vi
          .fn()
          .mockReturnValue(role ? { userId: 'approver-1', role } : undefined),
      };
      const executor = vehicleNoticeCreateExecutor(
        { prisma, tenantContext } as never,
        'vehicle_notice.create',
      );
      return { executor, prisma };
    }

    it('previews without writing', async () => {
      const { executor, prisma } = build(true, 'SALES');
      const preview = await executor.preview!({
        vehicle_id: VEHICLE_ID,
        type: 'WARNING',
        title: 'Bremse',
      });
      expect(preview).toMatchObject({
        entity: 'VehicleNotice',
        op: 'create',
        vehicle_id: VEHICLE_ID,
        type: 'WARNING',
        title: 'Bremse',
        body: null,
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuses a preview for a vehicle of another tenant', async () => {
      const { executor } = build(false, 'SALES');
      await expect(
        executor.preview!({
          vehicle_id: VEHICLE_ID,
          type: 'REMARK',
          title: 'x',
        }),
      ).rejects.toThrow(/not found/i);
    });

    it('applies the approved proposal as the approving user', async () => {
      const { executor } = build(true, 'SALES');
      const result = await executor.execute({
        vehicle_id: VEHICLE_ID,
        type: 'REMARK',
        title: 'Hinweis',
      });
      expect(result).toEqual({ id: 'notice-1', vehicle_id: VEHICLE_ID });
      expect(executor.buildResultSummary(result)).toEqual({
        vehicle_notice_id: 'notice-1',
        vehicle_id: VEHICLE_ID,
      });
    });

    it('rejects an approver without a notice write role', async () => {
      const { executor, prisma } = build(true, 'MECHANIC');
      await expect(
        executor.execute({
          vehicle_id: VEHICLE_ID,
          type: 'REMARK',
          title: 'Hinweis',
        }),
      ).rejects.toThrow(/OWNER, ADMIN, or SALES/);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });
});
