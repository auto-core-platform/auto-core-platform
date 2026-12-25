import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { MCP_TOOL_NAMES } from './mcp.constants.js';
import { McpReadToolService } from './mcp-read-tool.service.js';
import { McpReadToolServiceWave2 } from './mcp-read-tool.service.wave2.js';
import { MCP_TOOL_NAMES_WITH_WAVE2 } from './mcp-read-wave2-catalog.js';
import {
  MCP_SESSION_STACK,
  McpSessionService,
  type McpSessionStack,
} from './mcp-session.service.js';
import {
  OPEN_MCP_ACCESS_PROVIDERS,
  serveMcpSessions,
} from './mcp-session.spec.support.js';
import { selectMcpStackProviders } from './mcp-stack.providers.wave2.js';
import { McpToolHandlerService } from './mcp-tool-handler.service.js';
import { McpToolHandlerWave2Wrapper } from './mcp-tool-handler.wave2-wrapper.js';

const ENV = 'MCP_E2E_LEGACY_STACK';
const previousEnv = process.env[ENV];

const handlerMock = () => ({
  executeTool: jest.fn(async () => ({ ok: true })),
  recordInvalidWriteArguments: jest.fn(async () => undefined),
});

async function buildStack(value: string | undefined) {
  if (value === undefined) delete process.env[ENV];
  else process.env[ENV] = value;

  const handlers = { base: handlerMock(), wave2: handlerMock() };
  const moduleRef = await Test.createTestingModule({
    providers: [
      ...selectMcpStackProviders(),
      ...OPEN_MCP_ACCESS_PROVIDERS,
      { provide: McpToolHandlerService, useValue: handlers.base },
      { provide: McpToolHandlerWave2Wrapper, useValue: handlers.wave2 },
    ],
  })
    .useMocker(() => ({}))
    .compile();
  return {
    handlers,
    sessions: moduleRef.get(McpSessionService),
    stack: moduleRef.get<McpSessionStack>(MCP_SESSION_STACK),
    readTools: moduleRef.get(McpReadToolService),
  };
}

describe('selectMcpStackProviders', () => {
  let cleanup: (() => Promise<void>) | undefined;

  afterEach(async () => {
    await cleanup?.();
    cleanup = undefined;
    if (previousEnv === undefined) delete process.env[ENV];
    else process.env[ENV] = previousEnv;
  });

  it.each([
    {
      value: 'true',
      selected: 'base',
      unused: 'wave2',
      tools: MCP_TOOL_NAMES,
      readTool: McpReadToolService,
      logContext: 'McpSessionService',
    },
    ...[undefined, 'false'].map(
      (value) =>
        ({
          value,
          selected: 'wave2',
          unused: 'base',
          tools: MCP_TOOL_NAMES_WITH_WAVE2,
          readTool: McpReadToolServiceWave2,
          logContext: 'McpSessionServiceWave2',
        }) as const,
    ),
  ] as const)(
    'serves the $selected tools with the $selected handler for MCP_E2E_LEGACY_STACK=$value',
    async ({ value, selected, unused, tools, readTool, logContext }) => {
      const built = await buildStack(value);
      const served = await serveMcpSessions(built.sessions);
      const client = new Client({ name: 'stack-spec', version: '1.0.0' });
      cleanup = async () => {
        await client.close();
        await served.close();
      };
      await client.connect(
        new StreamableHTTPClientTransport(new URL(served.url), {
          requestInit: { headers: { 'x-test-user': 'u1|tenant-a' } },
        }),
      );

      const listed = (await client.listTools()).tools.map(({ name }) => name);
      await client.callTool({ name: 'list_sites', arguments: {} });

      expect([...listed].sort()).toEqual([...tools].sort());
      expect(built.readTools.constructor).toBe(readTool);
      expect(built.stack.logContext).toBe(logContext);
      const handler = built.handlers[selected];
      const call = ['list_sites', {}, expect.anything()];
      expect(handler.recordInvalidWriteArguments.mock.calls).toEqual([call]);
      expect(handler.executeTool.mock.calls).toEqual([call]);
      expect(
        built.handlers[unused].recordInvalidWriteArguments,
      ).not.toHaveBeenCalled();
      expect(built.handlers[unused].executeTool).not.toHaveBeenCalled();
    },
  );
});
