import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  buildAgentActionWhere,
  parseInclusiveEndDate,
} from './agent-action-log-query.builder.js';

describe('agent-action-log-query.builder', () => {
  it('treats date-only endDate as inclusive through end of UTC day', () => {
    const end = parseInclusiveEndDate('2026-10-03');
    expect(end.toISOString()).toBe('2026-10-03T23:59:59.999Z');
  });

  it('rejects invalid cursor values', () => {
    expect(() =>
      buildAgentActionWhere('tenant-1', {
        cursor: 'not-valid-base64',
      }),
    ).toThrow(BadRequestException);
  });

  it('rejects cursor with invalid createdAt', () => {
    const cursor = Buffer.from(
      JSON.stringify({ createdAt: 'not-a-date', id: 'log-1' }),
      'utf8',
    ).toString('base64url');

    expect(() =>
      buildAgentActionWhere('tenant-1', {
        cursor,
      }),
    ).toThrow(BadRequestException);
  });

  it('filters agent_id with a case-insensitive substring match', () => {
    expect(buildAgentActionWhere('tenant-1', { agentId: 'qa-fresh' })).toEqual({
      tenant_id: 'tenant-1',
      agent_id: { contains: 'qa-fresh', mode: 'insensitive' },
    });
  });

  it('filters action_type with a case-insensitive substring match', () => {
    expect(
      buildAgentActionWhere('tenant-1', {
        actionType: 'draft_workshop_order',
      }),
    ).toEqual({
      tenant_id: 'tenant-1',
      action_type: {
        contains: 'draft_workshop_order',
        mode: 'insensitive',
      },
    });
  });

  it('combines action type lists with the substring search', () => {
    const where = buildAgentActionWhere('tenant-1', {
      actionType: 'order',
      actionTypes: 'workshop_order.create, mcp.draft_workshop_order',
      excludeActionTypes: 'noop,',
    });
    expect(where.action_type).toEqual({
      contains: 'order',
      mode: 'insensitive',
      in: ['workshop_order.create', 'mcp.draft_workshop_order'],
      notIn: ['noop'],
    });
  });

  it('filters by exact trace_id when traceId is provided', () => {
    const traceId = '11111111-1111-1111-1111-111111111111';
    expect(buildAgentActionWhere('tenant-1', { traceId })).toEqual({
      tenant_id: 'tenant-1',
      trace_id: traceId,
    });
  });

  it('keeps tenant scoping when filtering by agent substring', () => {
    const where = buildAgentActionWhere('tenant-42', {
      agentId: 'mcp:QA-FRESH',
    });
    expect(where.tenant_id).toBe('tenant-42');
    expect(where.agent_id).toEqual({
      contains: 'mcp:QA-FRESH',
      mode: 'insensitive',
    });
  });

  it('rejects cursor when id is not a string', () => {
    const cursor = Buffer.from(
      JSON.stringify({
        createdAt: '2026-10-03T00:00:00.000Z',
        id: { bad: true },
      }),
      'utf8',
    ).toString('base64url');

    expect(() =>
      buildAgentActionWhere('tenant-1', {
        cursor,
      }),
    ).toThrow(BadRequestException);
  });
});
