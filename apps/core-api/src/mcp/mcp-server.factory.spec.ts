import { describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { MCP_TOOL_NAMES, MCP_WRITE_TOOL_NAMES } from './mcp.constants.js';
import {
  createMcpServer,
  MCP_REGISTERED_TOOL_INPUT_SCHEMAS,
} from './mcp-server.factory.js';
import { createMcpServerWithWave2Reads } from './mcp-server.factory.wave2.js';

describe('MCP registered tool input schemas', () => {
  it('registers an input schema for every tool', () => {
    for (const toolName of MCP_TOOL_NAMES) {
      expect(MCP_REGISTERED_TOOL_INPUT_SCHEMAS[toolName]).toBeDefined();
    }
  });

  it('registers the customer proposal tools with a closed schema', () => {
    const schema =
      MCP_REGISTERED_TOOL_INPUT_SCHEMAS.propose_customer_create as {
        safeParse: (value: unknown) => { success: boolean };
      };

    expect(
      schema.safeParse({
        customer_type: 'PRIVATE',
        first_name: 'Max',
        last_name: 'Mustermann',
        idempotency_key: 'aut613-create-1',
        contact_email_ok: true,
      }).success,
    ).toBe(false);
  });

  it('gives every write tool a dry_run argument', () => {
    for (const toolName of MCP_WRITE_TOOL_NAMES) {
      expect(MCP_REGISTERED_TOOL_INPUT_SCHEMAS[toolName]).toHaveProperty([
        'shape',
        'dry_run',
      ]);
    }
  });
});

it.each([createMcpServer, createMcpServerWithWave2Reads])(
  '%o refuses a tool call before handing it to the pipeline',
  async (createServer) => {
    const executeTool = vi.fn().mockResolvedValue({});
    const server = createServer(
      { executeTool },
      {
        agentId: 'spec-agent',
        onBehalfOfUserId: 'member-1',
        authorize: () => {
          throw new Error('Permission required for this tool');
        },
      },
    );
    const client = new Client({ name: 'policy-test', version: '1' });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    await Promise.all([
      client.connect(clientTransport),
      server.connect(serverTransport),
    ]);
    try {
      const result = await client.callTool({ name: 'whoami', arguments: {} });
      expect({ result, calls: executeTool.mock.calls }).toMatchObject({
        result: {
          isError: true,
          content: [{ text: 'Permission required for this tool' }],
        },
        calls: [],
      });
    } finally {
      await client.close();
      await server.close();
    }
  },
);
