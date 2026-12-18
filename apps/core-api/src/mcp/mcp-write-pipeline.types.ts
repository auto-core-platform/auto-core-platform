import type { AgentPolicyTier } from '@prisma/client';
import type { AgentActionRecordInput } from '../agent-action-log/agent-action-log.types.js';
import type { AgentPolicyEvaluateContext } from '../agent-policy/agent-policy.types.js';
import type { WouldChangeItem } from '../dry-run/dry-run.types.js';
import type { CustomerProposalResultFields } from './mcp-write-customer-result.js';
import type { VehicleProposalResultFields } from './mcp-write-vehicle-result.js';
import type { McpWriteToolName } from './mcp.constants.js';
import type { PUBLIC_API_APPOINTMENT_ACTION } from './mcp-public-api-write.constants.js';

/** Name a write execution runs under: an MCP write tool or an internal public API action. */
export type McpWriteExecutionName =
  McpWriteToolName | typeof PUBLIC_API_APPOINTMENT_ACTION;

/**
 * Principal of a pipeline write (ADR-0042 section 1): a user (`onBehalfOfUserId`) or a tenant API key
 * (`apiKeyId`, `agentId = api_key:<id>`). A key has no ambient site, so `siteId` carries the request's site.
 */
export type McpWriteToolContext = {
  agentId: string;
  onBehalfOfUserId?: string;
  apiKeyId?: string;
  siteId?: string;
};

export type McpWriteExecution = {
  toolName: McpWriteExecutionName;
  policyActionType: string;
  buildPolicyContext: (
    input: unknown,
  ) => AgentPolicyEvaluateContext | Promise<AgentPolicyEvaluateContext>;
  buildExecutionContext?: (input: unknown) => Promise<Record<string, unknown>>;
  execute: (
    input: unknown,
    executionContext?: Record<string, unknown>,
  ) => Promise<unknown>;
  buildResultSummary: (result: unknown) => unknown;
  buildLogMetadata?: (
    result: unknown,
  ) => Pick<AgentActionRecordInput, 'entityType' | 'entityId' | 'reversible'>;
  preview?: (
    input: unknown,
    executionContext?: Record<string, unknown>,
  ) => Promise<unknown>;
  executeOutsideTransaction?: boolean;
  refreshReplayResult?: (
    result: McpWriteToolResult,
  ) => Promise<McpWriteToolResult>;
};

export type McpWriteToolResult = {
  tool: McpWriteExecutionName;
  tier: AgentPolicyTier;
  status: 'executed' | 'needs_approval';
  would_change: WouldChangeItem[];
  result?: unknown;
  proposal?: unknown;
  pending_action_id?: string;
  trace_id?: string;
  replayed?: boolean;
  diff?:
    CustomerProposalResultFields['diff'] | VehicleProposalResultFields['diff'];
  duplicate_candidates?:
    | CustomerProposalResultFields['duplicate_candidates']
    | VehicleProposalResultFields['duplicate_candidates'];
  warnings?: CustomerProposalResultFields['warnings'];
};

export type McpWriteCall = {
  execution: McpWriteExecution;
  input: unknown;
  context: McpWriteToolContext;
  actionType: string;
  inputSummary: { tool: McpWriteExecutionName; args: unknown };
  tier: AgentPolicyTier;
  reasons: string[];
};

export type McpWriteSimulation = {
  preview: unknown;
  wouldChange: WouldChangeItem[];
  executionContext?: Record<string, unknown>;
};
