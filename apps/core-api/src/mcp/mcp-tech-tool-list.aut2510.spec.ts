import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { installCapabilityToolFilter } from './mcp-capability-tool-filter.js';
import type { McpCapabilityGateService } from './mcp-capability-gate.service.js';

const gate = {
  hiddenToolNames: () => Promise.resolve(new Set<string>()),
} as unknown as McpCapabilityGateService;

async function listNames(
  byRole: (() => Promise<ReadonlySet<string>>) | undefined,
) {
  const server = new McpServer({ name: 't', version: '1' });
  for (const name of [
    'propose_mechanic_finding',
    'list_workshop_tasks',
    'list_workshop_orders',
    'whoami',
  ]) {
    server.registerTool(name, { description: name }, () => ({ content: [] }));
  }
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  installCapabilityToolFilter(serverSide, gate, byRole);
  const client = new Client({ name: 'c', version: '1' });
  await client.connect(clientSide);
  const names = (await client.listTools()).tools.map((tool) => tool.name);
  await client.close();
  return names.sort();
}

describe('tools/list by role (AUT-2510)', () => {
  it('shows a TECH member only the allowed tools', async () => {
    const names = await listNames(() =>
      Promise.resolve(new Set(['list_workshop_orders', 'whoami'])),
    );
    expect(names).toEqual(['list_workshop_tasks', 'propose_mechanic_finding']);
  });

  it('hides every tool when the role lookup fails', async () => {
    expect(await listNames(() => Promise.reject(new Error('db down')))).toEqual(
      [],
    );
  });

  it('shows everything without a role filter', async () => {
    expect(await listNames(undefined)).toHaveLength(4);
  });
});
