import { describe, expect, it } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import type { ResolvedAgentPolicyRule } from '../agent-policy/agent-policy.types.js';
import {
  MCP_NEVER_EXPOSED_ACTIONS,
  MCP_READ_TOOL_NAMES,
} from './mcp.constants.js';
import {
  McpCapabilitiesService,
  type McpCapabilitiesPage,
  type McpCapability,
} from './mcp-capabilities.service.js';
import { decodeMcpCursor } from './mcp-output.util.js';
import {
  AGENT_USER,
  createService,
  FIREBASE_UID,
  policyRule,
  SESSION_EMAIL,
  TENANT_A,
  TENANT_A_RULES,
  TENANT_B,
} from './mcp-capabilities.service.spec.support.js';

// Visible tools: every read tool plus 16 write tools (release_reservation is HUMAN_ONLY).
const VISIBLE_TOOL_COUNT = MCP_READ_TOOL_NAMES.length + 17;

function byTool(data: McpCapability[]): Map<string, McpCapability> {
  return new Map(data.map((entry) => [entry.tool, entry]));
}

describe('McpCapabilitiesService.whoami', () => {
  it('includes the effective user locale and response-language instruction for agents', async () => {
    const { service, mcpUserLocale } = createService();
    mcpUserLocale.resolveEffectiveLocaleForSession.mockResolvedValue('en');

    const result = await service.whoami({ agentId: 'mcp:cursor' });

    expect(result.user_locale).toBe('en');
    expect(result.response_language_instruction).toMatch(/English/i);
  });

  it('reports the agent as caller with the on-behalf role, tenant, site, and mode', async () => {
    const { service, decisionLiveApply } = createService();
    decisionLiveApply.resolveEffectiveMode.mockResolvedValue('live');

    const result = await service.whoami({ agentId: 'mcp:cursor' });

    expect(result).toEqual({
      caller: { id: 'mcp:cursor', name: 'cursor', type: 'agent' },
      role: 'ADMIN',
      tenant: TENANT_A,
      site: { id: 'site-a1', name: 'Main site' },
      mode: 'live',
      user_locale: 'de',
      response_language_instruction: expect.stringContaining('Deutsch'),
    });
    expect(decisionLiveApply.resolveEffectiveMode).toHaveBeenCalledWith(
      TENANT_A.id,
    );
  });

  it('returns no contact details from the session', async () => {
    const { service } = createService();

    const serialized = JSON.stringify(
      await service.whoami({ agentId: 'mcp:cursor' }),
    );

    expect(serialized).not.toContain(SESSION_EMAIL);
    expect(serialized).not.toContain(FIREBASE_UID);
  });

  it('reports a null site and skips the site lookup when the session has no valid site', async () => {
    const { service, siteContext, prisma } = createService();
    siteContext.findSiteId.mockResolvedValue(null);

    const result = await service.whoami({ agentId: 'mcp:cursor' });

    expect(result.site).toBeNull();
    expect(prisma.site.findFirst).not.toHaveBeenCalled();
  });

  it('reports the human as caller when no agent identity is present', async () => {
    const { service, systemPrisma } = createService();
    systemPrisma.user.findUnique.mockResolvedValue({
      id: 'user-db-1',
      firstName: 'Ada',
      lastName: 'Example',
    });

    const result = await service.whoami({});

    expect(systemPrisma.user.findUnique).toHaveBeenCalledWith({
      where: { firebaseUid: FIREBASE_UID },
      select: { id: true, firstName: true, lastName: true },
    });
    expect(result.caller).toEqual({
      id: 'user-db-1',
      name: 'Ada Example',
      type: 'human_on_behalf',
    });
  });

  it('takes the tenant from the session and never reads another tenant', async () => {
    const { service, prisma } = createService();

    const result = await service.whoami({ agentId: 'mcp:cursor' });

    expect(prisma.tenant.findUnique).toHaveBeenCalledTimes(1);
    expect(prisma.tenant.findUnique).toHaveBeenCalledWith({
      where: { id: TENANT_A.id },
      select: { id: true, name: true },
    });
    expect(result.tenant).toEqual(TENANT_A);
    expect(JSON.stringify(result)).not.toContain(TENANT_B.name);
  });

  it('fails closed when the session has no tenant', async () => {
    const { service, authenticated } = createService();
    authenticated.user = { userId: FIREBASE_UID, email: SESSION_EMAIL };

    await expect(service.whoami({ agentId: 'mcp:cursor' })).rejects.toThrow(
      ForbiddenException,
    );
  });
});

/**
 * Reads every page of the catalog. A default page holds 25 tools and the catalog holds more,
 * so a check that depends on a write tool follows `next_cursor` rather than the first page.
 */
async function allCapabilityPages(
  service: McpCapabilitiesService,
): Promise<McpCapabilitiesPage> {
  const pages: McpCapabilitiesPage[] = [];
  let cursor: string | undefined;
  do {
    const page = await service.getCapabilities(
      cursor === undefined ? {} : { cursor },
    );
    pages.push(page);
    cursor = page.meta.next_cursor ?? undefined;
  } while (cursor !== undefined);
  return {
    ...pages[0],
    data: pages.flatMap((page) => page.data),
    meta: { ...pages[0].meta, next_cursor: null },
  };
}

describe('McpCapabilitiesService.getCapabilities', () => {
  it('lists read tools as enabled AUTO and write tools from the configured policy', async () => {
    const { service } = createService();

    const page = await allCapabilityPages(service);
    const tools = byTool(page.data);

    expect(page.data.map((entry) => entry.tool)).toEqual([
      ...MCP_READ_TOOL_NAMES,
      'draft_workshop_order',
      'reserve_part',
      'propose_line_item',
      'propose_registration_intake',
      'propose_workshop_booking',
      'propose_purchase_order',
      'propose_workshop_order_completion',
      'propose_invoice_draft_from_order',
      'propose_estimate_send',
      'request_workshop_media_upload',
      'propose_mechanic_finding',
      'propose_customer_create',
      'propose_customer_update',
      'propose_vehicle_create',
      'propose_vehicle_update',
      'propose_vehicle_notice_create',
      'generate_weekly_report_pdf',
    ]);
    expect(page.meta).toEqual({
      total: VISIBLE_TOOL_COUNT,
      page_size: 25,
      next_cursor: null,
    });
    expect(tools.get('reserve_part')).toEqual({
      tool: 'reserve_part',
      description: expect.any(String),
      tier: 'AUTO',
      access: 'write',
      enabled: true,
    });
    expect(tools.get('reserve_part')).not.toHaveProperty('disabled_reason');
    expect(tools.get('propose_line_item')).toMatchObject({
      tier: 'PROPOSE',
      access: 'write',
      enabled: true,
    });
    expect(tools.get('propose_customer_create')).toMatchObject({
      tier: 'PROPOSE',
      access: 'write',
      enabled: false,
      disabled_reason: 'policy_disabled',
    });
  });

  it.each(['OWNER', 'ADMIN'])(
    'lists the supervisor-only reads as enabled for %s',
    async (role) => {
      const { service, authenticated } = createService();
      authenticated.user = { ...AGENT_USER, role };

      const tools = byTool((await service.getCapabilities({})).data);

      expect(tools.get('get_agent_action')).toEqual({
        tool: 'get_agent_action',
        description: expect.any(String),
        tier: 'AUTO',
        access: 'read',
        enabled: true,
      });
    },
  );

  it.each(['SALES', 'TECH'])(
    'lists the supervisor-only reads as disabled for %s with the reason, and keeps other reads enabled',
    async (role) => {
      const { service, authenticated } = createService();
      authenticated.user = { ...AGENT_USER, role };

      const tools = byTool((await service.getCapabilities({})).data);

      for (const tool of [
        'list_audit_events',
        'get_entity_history',
        'get_agent_action',
        'list_agent_actions',
      ]) {
        expect(tools.get(tool)).toEqual({
          tool,
          description: expect.any(String),
          tier: 'AUTO',
          access: 'read',
          enabled: false,
          disabled_reason: 'role_not_permitted',
        });
      }
      expect(tools.get('get_customer')).toMatchObject({ enabled: true });
    },
  );

  it('marks a disabled write rule as enabled false with a reason and keeps its configured tier', async () => {
    const { service } = createService();

    const page = await allCapabilityPages(service);

    expect(byTool(page.data).get('draft_workshop_order')).toEqual({
      tool: 'draft_workshop_order',
      description: expect.any(String),
      tier: 'AUTO',
      access: 'write',
      enabled: false,
      disabled_reason: 'policy_disabled',
    });
  });

  it('reports a rule-level customer_facing escalation as PROPOSE, the tier every call enforces', async () => {
    const { service, agentPolicy } = createService();
    agentPolicy.getEffectiveRule.mockImplementation(
      async (actionType: string) =>
        actionType === 'inventory.part_reserve'
          ? policyRule('inventory.part_reserve', {
              conditions: { customer_facing: true },
            })
          : (TENANT_A_RULES[actionType] ?? null),
    );

    const page = await allCapabilityPages(service);

    expect(byTool(page.data).get('reserve_part')).toMatchObject({
      tier: 'PROPOSE',
      enabled: true,
    });
  });

  it('reads each write tool from policy and never hardcodes its tier', async () => {
    const { service, agentPolicy } = createService();

    await service.getCapabilities({});

    expect(agentPolicy.getEffectiveRule).toHaveBeenCalledWith(
      'workshop_order.create',
    );
    expect(agentPolicy.getEffectiveRule).toHaveBeenCalledWith(
      'inventory.part_reserve',
    );
    expect(agentPolicy.getEffectiveRule).toHaveBeenCalledWith(
      'inventory.part_release',
    );
    expect(agentPolicy.getEffectiveRule).toHaveBeenCalledWith(
      'workshop_order.propose_line',
    );
  });

  it('keeps invoice finalize, send, and payment.record human-only without MCP tools', async () => {
    const { service } = createService();
    const page = await allCapabilityPages(service);
    const toolNames = page.data.map((entry) => entry.tool);
    for (const action of [
      'invoice.finalize',
      'invoice.send',
      'payment.record',
    ]) {
      expect(toolNames).not.toContain(action);
      expect(page.human_only_actions).toContain(action);
    }
  });

  it('never lists a HUMAN_ONLY write action as a tool and names it in human_only_actions', async () => {
    const { service } = createService();

    const page = await allCapabilityPages(service);

    expect(page.data.map((entry) => entry.tool)).not.toContain(
      'release_reservation',
    );
    expect(page.human_only_actions).toEqual(
      [...MCP_NEVER_EXPOSED_ACTIONS, 'inventory.part_release'].sort(),
    );
  });

  it('lists the settings reads as enabled AUTO read tools for every role', async () => {
    const { service } = createService();

    const tools = byTool((await allCapabilityPages(service)).data);

    for (const tool of [
      'get_tenant_settings',
      'list_sites',
      'get_legal_entity',
    ]) {
      expect(tools.get(tool)).toEqual({
        tool,
        description: expect.any(String),
        tier: 'AUTO',
        access: 'read',
        enabled: true,
      });
    }
  });

  it('treats a missing policy rule as fail-closed: not a tool, named as human only', async () => {
    const { service, agentPolicy } = createService();
    agentPolicy.getEffectiveRule.mockImplementation(
      async (actionType: string) =>
        actionType === 'inventory.part_reserve'
          ? null
          : (TENANT_A_RULES[actionType] ?? null),
    );

    const page = await allCapabilityPages(service);

    expect(page.data.map((entry) => entry.tool)).not.toContain('reserve_part');
    expect(page.human_only_actions).toContain('inventory.part_reserve');
  });

  it('pages through the catalog with pageSize and an opaque cursor without gaps or repeats', async () => {
    const { service } = createService();
    const full = await allCapabilityPages(service);

    const first = await service.getCapabilities({ pageSize: 5 });
    expect(first.data).toHaveLength(5);
    expect(first.meta).toEqual({
      total: VISIBLE_TOOL_COUNT,
      page_size: 5,
      next_cursor: expect.any(String),
    });
    expect(decodeMcpCursor(first.meta.next_cursor as string)).toBe(5);

    const collected: McpCapability[] = [];
    let cursor: string | undefined;
    do {
      const page = await service.getCapabilities({ pageSize: 5, cursor });
      collected.push(...page.data);
      cursor = page.meta.next_cursor ?? undefined;
    } while (cursor);

    expect(collected).toEqual(full.data);
  });

  it('returns an empty page without a next cursor past the end of the catalog', async () => {
    const { service } = createService();
    const beyondEnd = Buffer.from('1000').toString('base64url');

    const page = await service.getCapabilities({ cursor: beyondEnd });

    expect(page.data).toEqual([]);
    expect(page.meta.next_cursor).toBeNull();
  });

  it('keeps tenant B policy out of tenant A and tenant A policy out of tenant B', async () => {
    const { service, agentPolicy, authenticated } = createService();
    const tenantBRules: Record<string, ResolvedAgentPolicyRule | null> = {
      ...TENANT_A_RULES,
      'workshop_order.create': policyRule('workshop_order.create', {
        enabled: true,
      }),
    };
    agentPolicy.getEffectiveRule.mockImplementation(
      async (actionType: string) => {
        const rules =
          authenticated.user?.tenantId === TENANT_B.id
            ? tenantBRules
            : TENANT_A_RULES;
        return rules[actionType] ?? null;
      },
    );

    const tenantA = byTool((await allCapabilityPages(service)).data);
    expect(tenantA.get('draft_workshop_order')).toMatchObject({
      enabled: false,
      disabled_reason: 'policy_disabled',
    });

    authenticated.user = {
      userId: FIREBASE_UID,
      email: SESSION_EMAIL,
      tenantId: TENANT_B.id,
      role: 'ADMIN',
      activeSiteId: 'site-b1',
    };
    const tenantB = await allCapabilityPages(service);
    expect(byTool(tenantB.data).get('draft_workshop_order')).toMatchObject({
      enabled: true,
    });
    expect(byTool(tenantB.data).get('draft_workshop_order')).not.toHaveProperty(
      'disabled_reason',
    );
    expect(JSON.stringify(tenantB)).not.toContain(TENANT_A.name);
  });

  it('keeps every returned entry to the compact contract fields', async () => {
    const { service } = createService();
    const allowedKeys = [
      'tool',
      'description',
      'tier',
      'access',
      'enabled',
      'disabled_reason',
    ];

    const page = await service.getCapabilities({});

    for (const entry of page.data) {
      expect(
        Object.keys(entry).filter((key) => !allowedKeys.includes(key)),
      ).toEqual([]);
    }
  });
});
