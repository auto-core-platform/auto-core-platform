import { describe, expect, it } from 'vitest';
import { isMcpToolAllowed, legacyAccess } from './permission-resolver.js';

/** AUT-2537: the read-only estimate tools carry the REST read right (`workshop.estimate.read`). */
describe('MCP estimate read tools role matrix', () => {
  it.each([
    ['list_estimates', 'OWNER', true],
    ['list_estimates', 'ADMIN', true],
    ['list_estimates', 'SALES', true],
    ['list_estimates', 'TECH', false],
    ['list_estimates', 'ACCOUNTING', false],
    ['get_estimate', 'OWNER', true],
    ['get_estimate', 'ADMIN', true],
    ['get_estimate', 'SALES', true],
    ['get_estimate', 'TECH', false],
    ['get_estimate', 'DEMO', false],
    ['list_estimate_lines', 'OWNER', true],
    ['list_estimate_lines', 'ADMIN', true],
    ['list_estimate_lines', 'SALES', true],
    ['list_estimate_lines', 'TECH', false],
    ['list_estimate_lines', 'DEMO', false],
  ] as const)('%s for %s: %s', (tool, role, allowed) => {
    expect(isMcpToolAllowed(tool, legacyAccess(role))).toBe(allowed);
  });
});
