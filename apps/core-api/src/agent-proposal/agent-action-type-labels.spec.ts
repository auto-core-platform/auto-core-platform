import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HUMAN_ONLY_FLOOR_ACTION_TYPES } from '../agent-policy/agent-policy-floor.js';
import { MCP_NEVER_EXPOSED_ACTIONS } from '../mcp/mcp.constants.js';

/**
 * AUT-2222: core-web labels every agent action type. The web test reads the
 * mirrored list; this spec fails when the backend knows a type the mirror lacks.
 */
const mirror = JSON.parse(
  readFileSync(
    join(process.cwd(), '../core-web/src/pages/agent/known-action-types.json'),
    'utf8',
  ),
) as string[];

const executorTypes = [
  ...readFileSync(
    join(
      process.cwd(),
      'src/pending-action-executor/pending-action-executor.types.ts',
    ),
    'utf8',
  )
    .split('export type PendingActionExecutor')[0]
    .matchAll(/'([a-z_]+\.[a-z_]+)'/g),
].map((m) => m[1]);

describe('agent action type label mirror', () => {
  it('lists every floor, MCP-withheld and executor action type', () => {
    const backend = new Set<string>([
      ...HUMAN_ONLY_FLOOR_ACTION_TYPES,
      ...MCP_NEVER_EXPOSED_ACTIONS,
      ...executorTypes,
    ]);
    expect(executorTypes.length).toBeGreaterThan(20);
    expect([...backend].filter((t) => !mirror.includes(t))).toEqual([]);
  });
});
