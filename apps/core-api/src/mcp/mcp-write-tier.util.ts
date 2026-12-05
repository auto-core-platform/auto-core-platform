import { AgentPolicyTier } from '@prisma/client';
import type {
  McpWriteExecutionName,
  McpWriteToolContext,
} from './mcp-write-pipeline.types.js';
import { MCP_WRITE_TIER_PROPOSE_CLAMP_TOOLS } from './mcp-write-tier-clamp.js';

/**
 * Server-side tier clamp for MCP writes. propose_line_item never executes on
 * its own, so an AUTO policy result is held at PROPOSE. Shared by the write
 * pipeline and get_capabilities so both report the same tier.
 */
export function effectiveMcpWriteTier(
  toolName: McpWriteExecutionName,
  tier: AgentPolicyTier,
  context?: Pick<McpWriteToolContext, 'apiKeyId'>,
): AgentPolicyTier {
  if (tier !== AgentPolicyTier.AUTO) {
    return tier;
  }
  // ADR-0042 section 4: every write of an API key principal is held at PROPOSE at least.
  if (context?.apiKeyId || MCP_WRITE_TIER_PROPOSE_CLAMP_TOOLS.has(toolName)) {
    return AgentPolicyTier.PROPOSE;
  }
  return tier;
}
