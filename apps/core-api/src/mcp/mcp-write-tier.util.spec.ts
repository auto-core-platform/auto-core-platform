import { describe, expect, it } from 'vitest';
import { AgentPolicyTier } from '@prisma/client';
import { effectiveMcpWriteTier } from './mcp-write-tier.util.js';

describe('effectiveMcpWriteTier', () => {
  it('holds propose_line_item at PROPOSE when policy says AUTO', () => {
    expect(
      effectiveMcpWriteTier('propose_line_item', AgentPolicyTier.AUTO),
    ).toBe(AgentPolicyTier.PROPOSE);
  });

  it('holds propose_workshop_booking at PROPOSE when policy says AUTO', () => {
    expect(
      effectiveMcpWriteTier('propose_workshop_booking', AgentPolicyTier.AUTO),
    ).toBe(AgentPolicyTier.PROPOSE);
  });

  it('holds propose_purchase_order at PROPOSE when policy says AUTO', () => {
    expect(
      effectiveMcpWriteTier('propose_purchase_order', AgentPolicyTier.AUTO),
    ).toBe(AgentPolicyTier.PROPOSE);
  });

  it('holds propose_mechanic_finding at PROPOSE when policy says AUTO', () => {
    expect(
      effectiveMcpWriteTier('propose_mechanic_finding', AgentPolicyTier.AUTO),
    ).toBe(AgentPolicyTier.PROPOSE);
  });

  it('holds propose_invoice_draft_from_order at PROPOSE when policy says AUTO', () => {
    expect(
      effectiveMcpWriteTier('propose_invoice_draft_from_order', AgentPolicyTier.AUTO),
    ).toBe(AgentPolicyTier.PROPOSE);
  });

  it('holds propose_estimate_send at PROPOSE when policy says AUTO', () => {
    expect(
      effectiveMcpWriteTier('propose_estimate_send', AgentPolicyTier.AUTO),
    ).toBe(AgentPolicyTier.PROPOSE);
  });

  it('holds propose_workshop_order_completion at PROPOSE when policy says AUTO', () => {
    expect(
      effectiveMcpWriteTier(
        'propose_workshop_order_completion',
        AgentPolicyTier.AUTO,
      ),
    ).toBe(AgentPolicyTier.PROPOSE);
  });

  it('keeps the policy tier in every other case', () => {
    expect(
      effectiveMcpWriteTier('propose_line_item', AgentPolicyTier.PROPOSE),
    ).toBe(AgentPolicyTier.PROPOSE);
    expect(
      effectiveMcpWriteTier('propose_line_item', AgentPolicyTier.HUMAN_ONLY),
    ).toBe(AgentPolicyTier.HUMAN_ONLY);
    expect(effectiveMcpWriteTier('reserve_part', AgentPolicyTier.AUTO)).toBe(
      AgentPolicyTier.AUTO,
    );
    expect(
      effectiveMcpWriteTier('draft_workshop_order', AgentPolicyTier.AUTO),
    ).toBe(AgentPolicyTier.AUTO);
  });
  it('holds every AUTO write of an API key principal at PROPOSE (ADR-0042 section 4)', () => {
    expect(
      effectiveMcpWriteTier('draft_workshop_order', AgentPolicyTier.AUTO, {
        apiKeyId: 'key-1',
      }),
    ).toBe(AgentPolicyTier.PROPOSE);
    expect(
      effectiveMcpWriteTier('public_api_appointment', AgentPolicyTier.AUTO),
    ).toBe(AgentPolicyTier.PROPOSE);
  });

  it('keeps a stricter tier for an API key principal', () => {
    expect(
      effectiveMcpWriteTier('public_api_appointment', AgentPolicyTier.HUMAN_ONLY, {
        apiKeyId: 'key-1',
      }),
    ).toBe(AgentPolicyTier.HUMAN_ONLY);
  });
});
