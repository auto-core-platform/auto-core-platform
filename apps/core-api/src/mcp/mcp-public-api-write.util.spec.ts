import { describe, expect, it } from 'vitest';
import { MCP_WRITE_TOOL_NAMES } from './mcp.constants.js';
import {
  PUBLIC_API_APPOINTMENT_ACTION,
  apiKeyAgentId,
} from './mcp-public-api-write.constants.js';
import { publicProposalExpiresAt } from './mcp-public-api-write.util.js';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('publicProposalExpiresAt', () => {
  const now = new Date('2026-01-10T08:00:00.000Z');

  it('caps at seven days for a slot further ahead', () => {
    const start = new Date(now.getTime() + 30 * DAY_MS).toISOString();
    expect(
      publicProposalExpiresAt({ scheduled_start_at: start }, now).getTime(),
    ).toBe(now.getTime() + 7 * DAY_MS);
  });

  it('ends at the slot start when it is sooner than seven days', () => {
    const start = new Date(now.getTime() + 2 * DAY_MS).toISOString();
    expect(
      publicProposalExpiresAt({ scheduled_start_at: start }, now).toISOString(),
    ).toBe(start);
  });

  it('falls back to seven days without a readable start', () => {
    expect(publicProposalExpiresAt({}, now).getTime()).toBe(
      now.getTime() + 7 * DAY_MS,
    );
    expect(publicProposalExpiresAt(null, now).getTime()).toBe(
      now.getTime() + 7 * DAY_MS,
    );
  });
});

describe('public API write action', () => {
  it('is not an MCP tool and adds no second tool under another name', () => {
    const names: readonly string[] = MCP_WRITE_TOOL_NAMES;
    expect(names).not.toContain(PUBLIC_API_APPOINTMENT_ACTION);
    expect(names).not.toContain('book_appointment');
    expect(names.filter((name) => name.includes('booking'))).toEqual([
      'propose_workshop_booking',
    ]);
  });

  it('records the principal as api_key:<id>', () => {
    expect(apiKeyAgentId('abc')).toBe('api_key:abc');
  });
});
