import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { useSetAgentPolicyRule, type AgentPolicyRule } from './agent-policy'
import { fetchJsonWithAuth } from './api-error'

vi.mock('./api-error', () => ({ fetchJsonWithAuth: vi.fn().mockResolvedValue({}) }))

const rule = { action_type: 'estimate.send_customer_message', conditions: { customer_facing: true } } as AgentPolicyRule

describe('useSetAgentPolicyRule', () => {
  it.each([true, false])('sends propose only with enabled=%s and keeps the stored conditions', async (enabled) => {
    const client = new QueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const { result } = renderHook(() => useSetAgentPolicyRule(), { wrapper })

    result.current.mutate({ rule, enabled })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(fetchJsonWithAuth).toHaveBeenLastCalledWith(
      '/api/agent-policy/rules/estimate.send_customer_message',
      expect.any(String),
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ tier: 'PROPOSE', enabled, conditions: { customer_facing: true } }),
      }),
    )
  })
})
