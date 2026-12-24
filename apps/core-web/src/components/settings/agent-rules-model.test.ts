import { describe, expect, it } from 'vitest'
import type { AgentPolicyRule } from '@/api/agent-policy'
import { agentRuleChoice, groupAgentRules } from './agent-rules-model'

const rule = (action_type: string, overrides: Partial<AgentPolicyRule> = {}): AgentPolicyRule => ({
  id: action_type,
  action_type,
  manual_only: false,
  tier: 'PROPOSE',
  conditions: {},
  enabled: true,
  version: 1,
  source: 'platform',
  created_at: '',
  updated_at: '',
  ...overrides,
})

describe('agentRuleChoice', () => {
  it.each([
    [{ enabled: false, tier: 'PROPOSE' }, 'off'],
    [{ enabled: true, tier: 'HUMAN_ONLY' }, 'off'],
    [{ enabled: true, tier: 'PROPOSE' }, 'propose'],
    [{ enabled: true, tier: 'AUTO' }, 'auto'],
  ] as const)('reads %o as %s', (input, expected) => {
    expect(agentRuleChoice(input)).toBe(expected)
  })
})

describe('groupAgentRules', () => {
  it('sorts by name, separates manual-only and leaves out rules a switch would not control', () => {
    const labels: Record<string, string> = { 'vehicle.create': 'b', 'customer.create': 'a', 'invoice.finalize': 'c' }
    const grouped = groupAgentRules(
      [rule('vehicle.create'), rule('customer.create'), rule('invoice.finalize', { manual_only: true }), rule('workshop_order.read'), rule('workshop_order.mechanic_finding'), rule('workshop_order.add_line', { tier: 'AUTO' })],
      (type) => labels[type] ?? type,
      'de',
    )

    expect(grouped.adjustable.map((row) => row.label)).toEqual(['a', 'b'])
    expect(grouped.manualOnly.map((row) => row.label)).toEqual(['c'])
  })
})
