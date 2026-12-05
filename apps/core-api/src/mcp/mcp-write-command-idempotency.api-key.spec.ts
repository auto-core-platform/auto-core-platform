import { ConflictException } from '@nestjs/common';
import { McpWriteCommandReceiptStatus } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { McpWriteCommandIdempotencyService } from './mcp-write-command-idempotency.service.js';

const receipt = {
  id: 'receipt-1',
  tenant_id: 'tenant-1',
  command_id: '51520000-0000-4000-8000-000000000001',
  on_behalf_of_user_id: null,
  api_key_id: 'key-1',
  agent_id: 'api_key:key-1',
  site_id: 'site-1',
  tool_name: 'public_api_appointment',
  args_fingerprint: 'fp-1',
  status: McpWriteCommandReceiptStatus.COMPLETED,
  original_trace_id: '00000000-0000-4000-8000-000000000099',
  response_json: {
    tool: 'public_api_appointment',
    tier: 'PROPOSE',
    status: 'needs_approval',
    would_change: [],
    pending_action_id: 'proposal-1',
  },
  updated_at: new Date(),
};

describe('McpWriteCommandIdempotencyService with an API key principal', () => {
  const findFirst = jest.fn();
  const create = jest.fn();
  const resolveSiteId = jest.fn();
  const listAuthorizedSiteIds = jest.fn();
  const service = new McpWriteCommandIdempotencyService(
    { mcpWriteCommandReceipt: { findFirst, create } } as unknown as PrismaService,
    { getTenantId: () => Promise.resolve('tenant-1') } as TenantContextService,
    { resolveSiteId, listAuthorizedSiteIds } as unknown as SiteContextService,
  );
  const begin = (apiKeyId: string, siteId = 'site-1') =>
    service.beginOrReplay({
      commandId: receipt.command_id,
      toolName: 'public_api_appointment',
      argsFingerprint: 'fp-1',
      context: { agentId: `api_key:${apiKeyId}`, apiKeyId, siteId },
      originalTraceId: '00000000-0000-4000-8000-000000000100',
    });

  beforeEach(() => jest.clearAllMocks());

  it('claims a receipt for the key with no user id and the body site', async () => {
    findFirst.mockResolvedValue(null);
    create.mockResolvedValue({ id: 'receipt-2' });

    await begin('key-1');

    expect(create.mock.calls[0][0].data).toEqual(
      expect.objectContaining({
        api_key_id: 'key-1',
        on_behalf_of_user_id: null,
        site_id: 'site-1',
        tool_name: 'public_api_appointment',
      }),
    );
    expect(resolveSiteId).not.toHaveBeenCalled();
  });

  it('replays the receipt of the same key without checking site memberships', async () => {
    findFirst.mockResolvedValue(receipt);

    const gate = await begin('key-1');

    expect(gate.kind).toBe('replay');
    expect(listAuthorizedSiteIds).not.toHaveBeenCalled();
  });

  it('answers another key, or another site, with a 409 that names no owner', async () => {
    findFirst.mockResolvedValue(receipt);

    await expect(begin('key-2')).rejects.toBeInstanceOf(ConflictException);
    await expect(begin('key-1', 'site-2')).rejects.toMatchObject({
      response: { code: 'MCP_COMMAND_IDEMPOTENCY_CONFLICT' },
    });
    await expect(begin('key-2')).rejects.not.toThrow(/key-1/);
  });
});
