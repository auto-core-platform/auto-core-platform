import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from './generated/openapi'
import { fetchJsonWithAuth } from './api-error'
import { i18n } from '@/lib/i18n'

export type AgentPolicyRule = components['schemas']['AgentPolicyRuleResponseDto']
type AgentPolicyRuleList = components['schemas']['AgentPolicyRuleListResponseDto']

const agentPolicyKeys = { rules: ['agent-policy', 'rules'] as const }

export function useAgentPolicyRules() {
  return useQuery({
    queryKey: agentPolicyKeys.rules,
    queryFn: ({ signal }) =>
      fetchJsonWithAuth<AgentPolicyRuleList>(
        '/api/agent-policy/rules',
        i18n.t('settings:assistant.loadFailed'),
        { signal },
      ),
  })
}

/**
 * Switches a rule on as "propose only" or off. The stored conditions are sent back so that a
 * stricter cap set through the API survives the change.
 */
export function useSetAgentPolicyRule() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...agentPolicyKeys.rules, 'set'],
    mutationFn: ({ rule, enabled }: { rule: AgentPolicyRule; enabled: boolean }) =>
      fetchJsonWithAuth<AgentPolicyRule>(
        `/api/agent-policy/rules/${encodeURIComponent(rule.action_type)}`,
        i18n.t('settings:assistant.saveFailed'),
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tier: 'PROPOSE', enabled, conditions: rule.conditions }),
        },
      ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: agentPolicyKeys.rules }),
  })
}
