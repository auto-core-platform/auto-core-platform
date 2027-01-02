import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentPolicyTier } from '@prisma/client';
import {
  buildWriteExecution,
  createPipelineDryRunFixture,
  DRY_RUN_MINIMAL_INPUTS,
  installOutboundSideEffectSpies,
  MCP_WRITE_TOOL_NAMES,
} from './mcp-write-dry-run.contract.spec.support.js';

const PROPOSE_TOOLS = MCP_WRITE_TOOL_NAMES.filter(
  (name) => name.startsWith('propose_') || name.startsWith('request_'),
);

const agentProposalReads = {
  agentProposal: { findFirst: vi.fn().mockResolvedValue(null) },
};

describe('MCP propose/request tools without dry_run (AUT-2646)', () => {
  let fixture: Awaited<ReturnType<typeof createPipelineDryRunFixture>>;
  let outboundSpies: ReturnType<typeof installOutboundSideEffectSpies>;

  beforeEach(async () => {
    outboundSpies = installOutboundSideEffectSpies();
    fixture = await createPipelineDryRunFixture();
  });

  afterEach(() => {
    outboundSpies.restore();
  });

  it.each(PROPOSE_TOOLS)(
    '%s without dry_run and without approval only records a pending proposal',
    async (toolName) => {
      fixture.mockAgentPolicy.evaluateAction.mockResolvedValue({
        tier: AgentPolicyTier.PROPOSE,
        reasons: ['propose'],
        rule_id: 'rule-1',
        rule_version: 1,
      });
      fixture.mockCommandIdempotency.beginOrReplay.mockResolvedValue({
        kind: 'execute',
        claim: { receiptId: 'receipt-1', originalTraceId: 'trace-1' },
      });
      fixture.mockAgentActionLog.recordInTransaction.mockResolvedValue({
        traceId: 'trace-propose',
      });
      fixture.txAgentProposalCreate.mockResolvedValue({
        id: '00000000-0000-4000-8000-0000000000aa',
        status: 'PENDING',
        expires_at: new Date('2099-01-01T00:00:00.000Z'),
      });
      fixture.mockPrisma.$transaction.mockImplementation(
        (callback: (tx: unknown) => unknown) =>
          callback({
            agentProposal: {
              create: fixture.txAgentProposalCreate,
              findFirst: vi.fn().mockResolvedValue(null),
            },
            $executeRaw: vi.fn().mockResolvedValue(1),
          }),
      );
      Object.assign(fixture.mockPrisma, agentProposalReads);
      const execution = buildWriteExecution(toolName, fixture.executors);

      const result = await fixture.service.run(
        execution,
        {
          command_id: '51500000-0000-4000-8000-000000000601',
          ...(DRY_RUN_MINIMAL_INPUTS[toolName] ?? {}),
        },
        fixture.mockContext,
      );

      expect(result).not.toHaveProperty('dry_run');
      expect(result).toMatchObject({
        tier: 'PROPOSE',
        status: 'needs_approval',
      });
      expect(
        fixture.mockAgentActionLog.recordInTransaction,
      ).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'PROPOSED' }),
        expect.anything(),
      );
      expect(
        fixture.mockAgentActionLog.recordInTransaction,
      ).not.toHaveBeenCalledWith(
        expect.objectContaining({ status: 'EXECUTED' }),
        expect.anything(),
      );
      expect(fixture.txAgentProposalCreate).toHaveBeenCalledTimes(1);
      outboundSpies.assertNoOutboundSideEffects();
    },
  );
});
