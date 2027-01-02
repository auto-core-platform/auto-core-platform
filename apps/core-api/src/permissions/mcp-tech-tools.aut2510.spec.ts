import { describe, expect, it } from 'vitest';
import { MCP_TOOL_NAMES_WITH_WAVE2 } from '../mcp/mcp-read-wave2-catalog.js';
import {
  isMcpToolAllowed,
  legacyAccess,
  MCP_TECH_TOOL_PERMISSIONS,
} from './permission-resolver.js';

const TECH_TOOLS = ['propose_mechanic_finding', 'list_workshop_tasks'];

describe('MCP tools for TECH (AUT-2510)', () => {
  it('allows TECH exactly the named mechanic tools', () => {
    expect(Object.keys(MCP_TECH_TOOL_PERMISSIONS).sort()).toEqual(
      [...TECH_TOOLS].sort(),
    );
    for (const tool of TECH_TOOLS) {
      expect(isMcpToolAllowed(tool, legacyAccess('TECH'))).toBe(true);
    }
  });

  it.each(MCP_TOOL_NAMES_WITH_WAVE2.filter((t) => !TECH_TOOLS.includes(t)))(
    'refuses %s for TECH',
    (tool) => {
      expect(isMcpToolAllowed(tool, legacyAccess('TECH'))).toBe(false);
    },
  );

  it('refuses a tool outside the table and a TECH member without the permission', () => {
    expect(isMcpToolAllowed('drop_all_tables', legacyAccess('TECH'))).toBe(
      false,
    );
    const withoutPermission = { role: 'TECH', permissions: new Set() } as never;
    for (const tool of TECH_TOOLS) {
      expect(isMcpToolAllowed(tool, withoutPermission)).toBe(false);
    }
  });

  it('keeps the propose tool closed for DEMO and ACCOUNTING', () => {
    for (const role of ['DEMO', 'ACCOUNTING'] as const) {
      expect(
        isMcpToolAllowed('propose_mechanic_finding', legacyAccess(role)),
      ).toBe(false);
    }
  });
});
