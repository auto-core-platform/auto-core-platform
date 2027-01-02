import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { AgentPolicyTier, McpWriteCommandReceiptStatus } from '@prisma/client';
import { Test, TestingModule } from '@nestjs/testing';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  MCP_COMMAND_IDEMPOTENCY_CONFLICT,
  MCP_COMMAND_IN_FLIGHT_LEASE_MS,
  McpWriteCommandIdempotencyService,
} from './mcp-write-command-idempotency.service.js';

const baseReceipt = {
  id: 'receipt-1',
  tenant_id: 'tenant-1',
  command_id: '51500000-0000-4000-8000-000000000001',
  on_behalf_of_user_id: 'user-1',
  agent_id: 'mcp:agent-a',
  site_id: 'site-1',
  tool_name: 'draft_workshop_order',
  args_fingerprint: 'fp-1',
  status: McpWriteCommandReceiptStatus.COMPLETED,
  original_trace_id: '00000000-0000-4000-8000-000000000099',
  response_json: {
    tool: 'draft_workshop_order',
    tier: 'AUTO',
    status: 'executed',
    would_change: [],
    result: { id: 'order-1' },
    trace_id: '00000000-0000-4000-8000-000000000099',
  },
  updated_at: new Date(),
};

describe('McpWriteCommandIdempotencyService', () => {
  let service: McpWriteCommandIdempotencyService;
  let prisma: {
    mcpWriteCommandReceipt: {
      findFirst: Mock;
      create: Mock;
      update: Mock;
      updateMany: Mock;
      deleteMany: Mock;
    };
    agentProposal: { findFirst: Mock };
  };
  let siteContext: {
    resolveSiteId: Mock;
    listAuthorizedSiteIds: Mock;
  };
  let tenantContext: { getTenantId: Mock };

  const context = { agentId: 'mcp:other-session', onBehalfOfUserId: 'user-1' };

  beforeEach(async () => {
    prisma = {
      mcpWriteCommandReceipt: {
        findFirst: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        updateMany: vi.fn(),
        deleteMany: vi.fn(),
      },
      agentProposal: { findFirst: vi.fn() },
    };
    siteContext = {
      resolveSiteId: vi.fn().mockResolvedValue('site-1'),
      listAuthorizedSiteIds: vi.fn().mockResolvedValue(['site-1']),
    };
    tenantContext = { getTenantId: vi.fn().mockResolvedValue('tenant-1') };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        McpWriteCommandIdempotencyService,
        { provide: PrismaService, useValue: prisma },
        { provide: SiteContextService, useValue: siteContext },
        { provide: TenantContextService, useValue: tenantContext },
      ],
    }).compile();

    service = module.get(McpWriteCommandIdempotencyService);
  });

  it('replays a completed receipt for another MCP agent session on the same on-behalf user', async () => {
    prisma.mcpWriteCommandReceipt.findFirst.mockResolvedValue(baseReceipt);

    const gate = await service.beginOrReplay({
      commandId: baseReceipt.command_id,
      toolName: 'draft_workshop_order',
      argsFingerprint: 'fp-1',
      context,
      originalTraceId: '00000000-0000-4000-8000-000000000100',
    });

    expect(gate.kind).toBe('replay');
    if (gate.kind === 'replay') {
      expect(gate.result.replayed).toBe(true);
      expect(gate.result.trace_id).toBe(baseReceipt.original_trace_id);
      expect(gate.result.result).toEqual({ id: 'order-1' });
    }
  });

  it('returns MCP_COMMAND_IDEMPOTENCY_CONFLICT when the active site differs', async () => {
    prisma.mcpWriteCommandReceipt.findFirst.mockResolvedValue(baseReceipt);
    siteContext.resolveSiteId.mockResolvedValue('site-2');

    await expect(
      service.beginOrReplay({
        commandId: baseReceipt.command_id,
        toolName: 'draft_workshop_order',
        argsFingerprint: 'fp-1',
        context,
        originalTraceId: 'trace-new',
      }),
    ).rejects.toMatchObject({
      response: { code: MCP_COMMAND_IDEMPOTENCY_CONFLICT },
    });
  });

  it('forbids replay when the caller lost membership on the stored site', async () => {
    prisma.mcpWriteCommandReceipt.findFirst.mockResolvedValue(baseReceipt);
    siteContext.listAuthorizedSiteIds.mockResolvedValue([]);

    await expect(
      service.beginOrReplay({
        commandId: baseReceipt.command_id,
        toolName: 'draft_workshop_order',
        argsFingerprint: 'fp-1',
        context,
        originalTraceId: 'trace-new',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('reclaims a stale IN_FLIGHT receipt for execution', async () => {
    const stale = {
      ...baseReceipt,
      status: McpWriteCommandReceiptStatus.IN_FLIGHT,
      response_json: null,
      updated_at: new Date(Date.now() - MCP_COMMAND_IN_FLIGHT_LEASE_MS - 1_000),
    };
    prisma.mcpWriteCommandReceipt.findFirst.mockResolvedValue(stale);
    prisma.agentProposal.findFirst.mockResolvedValue(null);
    prisma.mcpWriteCommandReceipt.updateMany.mockResolvedValue({ count: 1 });

    const gate = await service.beginOrReplay({
      commandId: stale.command_id,
      toolName: 'draft_workshop_order',
      argsFingerprint: 'fp-1',
      context,
      originalTraceId: 'trace-new',
    });

    expect(gate).toEqual({
      kind: 'execute',
      claim: {
        receiptId: stale.id,
        originalTraceId: stale.original_trace_id,
      },
    });
  });

  it('lets only one concurrent reclaim win', async () => {
    prisma.mcpWriteCommandReceipt.updateMany.mockResolvedValueOnce({
      count: 1,
    });
    prisma.mcpWriteCommandReceipt.updateMany.mockResolvedValueOnce({
      count: 0,
    });

    expect(await service.tryReclaimStaleInFlight('receipt-1', 'tenant-1')).toBe(
      true,
    );
    expect(await service.tryReclaimStaleInFlight('receipt-1', 'tenant-1')).toBe(
      false,
    );
  });

  it('does not replay from another tenant', async () => {
    prisma.mcpWriteCommandReceipt.findFirst.mockResolvedValue(null);
    prisma.mcpWriteCommandReceipt.create.mockResolvedValue({
      id: 'new-receipt',
      original_trace_id: 'trace-new',
    });

    await service.beginOrReplay({
      commandId: '51500000-0000-4000-8000-000000000002',
      toolName: 'draft_workshop_order',
      argsFingerprint: 'fp-1',
      context,
      originalTraceId: 'trace-new',
    });

    expect(prisma.mcpWriteCommandReceipt.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ tenant_id: 'tenant-1' }),
      }),
    );
  });

  it('completes a pending proposal into the receipt without using action logs', async () => {
    const inFlight = {
      ...baseReceipt,
      status: McpWriteCommandReceiptStatus.IN_FLIGHT,
      response_json: null,
      tool_name: 'propose_line_item',
      updated_at: new Date(),
    };
    prisma.mcpWriteCommandReceipt.findFirst.mockResolvedValue(inFlight);
    prisma.agentProposal.findFirst.mockResolvedValue({
      id: 'proposal-9',
      tier: AgentPolicyTier.PROPOSE,
      payload_json: { line: 1 },
      preview_json: {
        would_change: [],
        preview: { id: 'preview' },
      },
    });
    prisma.mcpWriteCommandReceipt.update.mockResolvedValue(inFlight);

    const gate = await service.beginOrReplay({
      commandId: inFlight.command_id,
      toolName: 'propose_line_item',
      argsFingerprint: 'fp-1',
      context,
      originalTraceId: inFlight.original_trace_id,
    });

    expect(gate.kind).toBe('replay');
    expect(prisma.agentProposal.findFirst).toHaveBeenCalled();
    expect(prisma.mcpWriteCommandReceipt.update).toHaveBeenCalled();
  });

  it('throws MCP_COMMAND_IN_FLIGHT for a fresh IN_FLIGHT row', async () => {
    const inFlight = {
      ...baseReceipt,
      status: McpWriteCommandReceiptStatus.IN_FLIGHT,
      response_json: null,
      updated_at: new Date(),
    };
    prisma.mcpWriteCommandReceipt.findFirst.mockResolvedValue(inFlight);
    prisma.agentProposal.findFirst.mockResolvedValue(null);
    prisma.mcpWriteCommandReceipt.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.beginOrReplay({
        commandId: inFlight.command_id,
        toolName: 'draft_workshop_order',
        argsFingerprint: 'fp-1',
        context,
        originalTraceId: 'trace-new',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
  describe('with an API key principal', () => {
    const keyReceipt = {
      ...baseReceipt,
      on_behalf_of_user_id: null,
      api_key_id: 'key-1',
      agent_id: 'api_key:key-1',
      tool_name: 'public_api_appointment',
      response_json: {
        tool: 'public_api_appointment',
        tier: 'PROPOSE',
        status: 'needs_approval',
        would_change: [],
        pending_action_id: 'proposal-1',
      },
    };
    const begin = (apiKeyId: string, siteId = 'site-1') =>
      service.beginOrReplay({
        commandId: keyReceipt.command_id,
        toolName: 'public_api_appointment',
        argsFingerprint: 'fp-1',
        context: { agentId: `api_key:${apiKeyId}`, apiKeyId, siteId },
        originalTraceId: '00000000-0000-4000-8000-000000000100',
      });

    it('claims a receipt for the key with no user id and the body site', async () => {
      prisma.mcpWriteCommandReceipt.findFirst.mockResolvedValue(null);
      prisma.mcpWriteCommandReceipt.create.mockResolvedValue({
        id: 'receipt-2',
      });

      await begin('key-1');

      expect(
        prisma.mcpWriteCommandReceipt.create.mock.calls[0][0].data,
      ).toEqual(
        expect.objectContaining({
          api_key_id: 'key-1',
          on_behalf_of_user_id: null,
          site_id: 'site-1',
          tool_name: 'public_api_appointment',
        }),
      );
      expect(siteContext.resolveSiteId).not.toHaveBeenCalled();
    });

    it('replays the receipt of the same key without checking site memberships', async () => {
      prisma.mcpWriteCommandReceipt.findFirst.mockResolvedValue(keyReceipt);

      const gate = await begin('key-1');

      expect(gate.kind).toBe('replay');
      expect(siteContext.listAuthorizedSiteIds).not.toHaveBeenCalled();
    });

    it.each([
      ['another key', 'key-2', 'site-1'],
      ['another site', 'key-1', 'site-2'],
    ])(
      'answers %s with a 409 that names no owner',
      async (_name, key, site) => {
        prisma.mcpWriteCommandReceipt.findFirst.mockResolvedValue(keyReceipt);

        const error: unknown = await begin(key, site).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(ConflictException);
        expect((error as ConflictException).getResponse()).toMatchObject({
          code: MCP_COMMAND_IDEMPOTENCY_CONFLICT,
        });
        expect(
          JSON.stringify((error as ConflictException).getResponse()),
        ).not.toContain('key-1');
      },
    );
  });
});
