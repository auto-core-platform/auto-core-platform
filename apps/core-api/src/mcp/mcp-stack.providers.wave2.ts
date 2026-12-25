import type { Provider, Type } from '@nestjs/common';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { McpReadToolService } from './mcp-read-tool.service.js';
import { McpReadToolServiceWave2 } from './mcp-read-tool.service.wave2.js';
import {
  createMcpServer,
  type McpServerSessionContext,
} from './mcp-server.factory.js';
import { createMcpServerWithWave2Reads } from './mcp-server.factory.wave2.js';
import {
  MCP_SESSION_STACK,
  McpSessionService,
  type McpSessionStack,
} from './mcp-session.service.js';
import { McpToolHandlerService } from './mcp-tool-handler.service.js';
import { McpToolHandlerWave2Wrapper } from './mcp-tool-handler.wave2-wrapper.js';

function useLegacyMcpStackForE2e(): boolean {
  return process.env.MCP_E2E_LEGACY_STACK === 'true';
}

/** Pairs a tool handler with the server factory that registers the tools it can run. */
function sessionStackProvider<
  THandler extends McpSessionStack['toolHandler'],
>(stack: {
  handler: Type<THandler>;
  createServer: (
    toolHandler: THandler,
    context: McpServerSessionContext,
  ) => McpServer;
  logContext: string;
}): Provider {
  return {
    provide: MCP_SESSION_STACK,
    inject: [stack.handler],
    useFactory: (toolHandler: THandler): McpSessionStack => ({
      logContext: stack.logContext,
      toolHandler,
      createServer: (context) => stack.createServer(toolHandler, context),
    }),
  };
}

/** Default MCP read stack: compliance reads plus wave-2 shop reads (legacy e2e can pin the base stack). */
export function selectMcpStackProviders(): Provider[] {
  const legacy = useLegacyMcpStackForE2e();
  return [
    {
      provide: McpReadToolService,
      useClass: legacy ? McpReadToolService : McpReadToolServiceWave2,
    },
    legacy
      ? sessionStackProvider({
          handler: McpToolHandlerService,
          createServer: createMcpServer,
          logContext: 'McpSessionService',
        })
      : sessionStackProvider({
          handler: McpToolHandlerWave2Wrapper,
          createServer: createMcpServerWithWave2Reads,
          // Log context of the default stack; log filters may rely on it.
          logContext: 'McpSessionServiceWave2',
        }),
    McpSessionService,
  ];
}

/** The variable is read once, when this module loads. */
export const MCP_STACK_PROVIDERS_WAVE2 = selectMcpStackProviders();
