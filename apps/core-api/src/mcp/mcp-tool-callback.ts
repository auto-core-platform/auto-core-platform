import { toMcpJsonObject } from './mcp-output.util.js';
import { withShortInvalidInputMessage } from './mcp-invalid-input.message.js';

type McpToolSession = {
  agentId: string;
  onBehalfOfUserId: string;
  authorize: (tool: string) => Promise<void>;
};

/** The registered callback of one tool: authorize, run, answer as JSON text plus structured content. */
export function createMcpToolCallback<TName extends string>(
  toolName: TName,
  session: McpToolSession,
  executeTool: (
    toolName: TName,
    args: unknown,
    context: { agentId: string; onBehalfOfUserId: string },
  ) => Promise<unknown>,
) {
  return async (args: unknown) => {
    await session.authorize(toolName);
    const result = await withShortInvalidInputMessage(() =>
      executeTool(toolName, args, {
        agentId: session.agentId,
        onBehalfOfUserId: session.onBehalfOfUserId,
      }),
    );
    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify(result),
          _meta: { untrusted_data: true },
        },
      ],
      structuredContent: toMcpJsonObject(result),
      _meta: { untrusted_data: true },
    };
  };
}
