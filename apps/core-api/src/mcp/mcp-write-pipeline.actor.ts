import type { McpWriteToolContext } from './mcp-write-pipeline.types.js';

/**
 * Actor columns of an `agent_action_logs` row written for a pipeline call: `API_KEY` with the key id for a
 * public API principal (ADR-0042 section 9), `AGENT` on behalf of a user otherwise.
 */
export function writeLogActor(context: McpWriteToolContext) {
  if (context.apiKeyId) {
    return {
      actorType: 'API_KEY' as const,
      agentId: context.agentId,
      apiKeyId: context.apiKeyId,
    };
  }
  return {
    actorType: 'AGENT' as const,
    agentId: context.agentId,
    onBehalfOfUserId: context.onBehalfOfUserId,
  };
}
