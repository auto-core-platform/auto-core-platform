import { describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { MCP_TOOL_NAMES, MCP_WRITE_TOOL_NAMES } from './mcp.constants.js';
import { createMcpServer } from './mcp-server.factory.js';
import { createMcpServerWithWave2Reads } from './mcp-server.factory.wave2.js';
import { MCP_TOOL_NAMES_WITH_WAVE2 } from './mcp-read-wave2-catalog.js';

type CreateServer =
  typeof createMcpServer | typeof createMcpServerWithWave2Reads;

async function connect(createServer: CreateServer) {
  const executeTool = vi.fn().mockResolvedValue({
    data: [],
    meta: { page_size: 5, next_cursor: null, total: 0 },
    truncated: false,
  });
  const server = createServer(
    { executeTool },
    {
      agentId: 'spec-agent',
      onBehalfOfUserId: 'member-1',
      authorize: () => Promise.resolve(),
    },
  );
  const client = new Client({ name: 'strict-input-test', version: '1' });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return { client, executeTool };
}

function textOf(result: unknown): string {
  const content = (result as { content: { text: string }[] }).content;
  return content[0]?.text ?? '';
}

describe.each([
  ['base', createMcpServer, MCP_TOOL_NAMES],
  ['wave2', createMcpServerWithWave2Reads, MCP_TOOL_NAMES_WITH_WAVE2],
] as const)(
  'MCP strict tool input (AUT-2646), %s server',
  (_n, create, names) => {
    it('rejects { __unknown: 1 } on every tool and never runs it', async () => {
      const { client, executeTool } = await connect(create);
      for (const name of names) {
        const result = await client.callTool({
          name,
          arguments: { __unknown: 1 },
        });
        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain("Unbekanntes Argument '__unknown'");
        expect(textOf(result)).toContain('erlaubt:');
      }
      expect(executeTool).not.toHaveBeenCalled();
      await client.close();
    });

    it('rejects a misspelled dry_run on every write tool without executing', async () => {
      const { client, executeTool } = await connect(create);
      for (const name of MCP_WRITE_TOOL_NAMES) {
        const result = await client.callTool({
          name,
          arguments: { dryrun: true },
        });
        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain("Unbekanntes Argument 'dryrun'");
      }
      expect(executeTool).not.toHaveBeenCalled();
      await client.close();
    });

    it('names the allowed arguments for list_vendors', async () => {
      const { client } = await connect(create);
      const result = await client.callTool({
        name: 'list_vendors',
        arguments: { search: 'QA24-R17' },
      });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain(
        "Unbekanntes Argument 'search'; erlaubt: query, pageSize, cursor",
      );
      await client.close();
    });

    it.each([
      ['search_customers', { search: 'x', type: 'BUSINESS' }, "'type'"],
      ['search_vehicles', { search: 'x', limit: 5 }, "'limit'"],
    ])(
      '%s rejects an unknown filter with the allowed arguments',
      async (name, args, key) => {
        const { client, executeTool } = await connect(create);
        const result = await client.callTool({ name, arguments: args });
        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain(
          `Unbekanntes Argument ${key}; erlaubt: search, page, page_size, pageSize`,
        );
        expect(executeTool).not.toHaveBeenCalled();
        await client.close();
      },
    );

    it('still runs a valid call with all known arguments', async () => {
      const { client, executeTool } = await connect(create);
      const args = { query: 'QA24', pageSize: 5 };
      const result = await client.callTool({
        name: 'list_vendors',
        arguments: args,
      });
      expect(result.isError).toBeFalsy();
      expect(executeTool).toHaveBeenCalledWith(
        'list_vendors',
        args,
        expect.anything(),
      );
      await client.close();
    });

    it('keeps the SDK JSON-RPC code InvalidParams (-32602) for unknown tool, wrong type and unknown key', async () => {
      const { client } = await connect(create);
      const unknownTool = await client.callTool({
        name: 'no_such_tool',
        arguments: {},
      });
      const wrongType = await client.callTool({
        name: 'list_vendors',
        arguments: { pageSize: 'ten' },
      });
      const unknownKey = await client.callTool({
        name: 'list_vendors',
        arguments: { search: 'x' },
      });
      for (const result of [unknownTool, wrongType, unknownKey]) {
        expect(result.isError).toBe(true);
        expect(textOf(result)).toMatch(/^MCP error -32602: /);
      }
      expect(textOf(unknownTool)).toContain('no_such_tool');
      await client.close();
    });
  },
);
