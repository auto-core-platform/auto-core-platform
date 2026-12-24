import { fireEvent, render, screen, within } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentPolicyRule } from '@/api/agent-policy'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { AgentRulesSettingsTab } from './AgentRulesSettingsTab'

const state = vi.hoisted(() => ({
  rules: { data: undefined as unknown, isError: false, refetch: vi.fn() },
  mutate: vi.fn(),
  canUpdate: true,
}))

vi.mock('@/api/agent-policy', () => ({
  useAgentPolicyRules: () => state.rules,
  useSetAgentPolicyRule: () => ({ mutate: state.mutate, isPending: false }),
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => ({}) }))
vi.mock('@/access/access', () => ({ can: () => state.canUpdate }))

const rule = (action_type: string, overrides: Partial<AgentPolicyRule> = {}): AgentPolicyRule => ({
  id: action_type,
  action_type,
  manual_only: false,
  tier: 'PROPOSE',
  conditions: {},
  enabled: false,
  version: 1,
  source: 'platform',
  created_at: '',
  updated_at: '',
  ...overrides,
})

const row = (type: string) => within(screen.getByTestId(`agent-rule-${type}`))

beforeAll(async () => {
  await i18n.changeLanguage('de')
  await Promise.all([ensureNamespaceLoaded('settings'), ensureNamespaceLoaded('agent')])
})

beforeEach(() => {
  state.mutate.mockReset()
  state.canUpdate = true
  state.rules = {
    data: { data: [rule('customer.create'), rule('invoice.finalize', { manual_only: true, tier: 'HUMAN_ONLY' })] },
    isError: false,
    refetch: vi.fn(),
  }
})

describe('AgentRulesSettingsTab', () => {
  it('switches a rule to propose only', () => {
    render(<AgentRulesSettingsTab />)

    expect(row('customer.create').getByText('Kunden anlegen')).toBeInTheDocument()
    expect(row('customer.create').getByRole('radio', { name: 'Aus' })).toBeChecked()
    fireEvent.click(row('customer.create').getByRole('radio', { name: 'Nur Vorschlag' }))

    expect(state.mutate).toHaveBeenCalledWith(
      { rule: expect.objectContaining({ action_type: 'customer.create' }), enabled: true },
      expect.anything(),
    )
  })

  it('does not save when the active choice is tapped again', () => {
    render(<AgentRulesSettingsTab />)

    fireEvent.click(row('customer.create').getByRole('radio', { name: 'Aus' }))

    expect(state.mutate).not.toHaveBeenCalled()
  })

  it('shows manual-only actions with an explanation and no switch', () => {
    render(<AgentRulesSettingsTab />)

    expect(screen.getByText('Immer von einem Menschen. Nicht abschaltbar.')).toBeInTheDocument()
    expect(row('invoice.finalize').getByText('Rechnung abschließen')).toBeInTheDocument()
    expect(row('invoice.finalize').queryByRole('radio')).not.toBeInTheDocument()
  })

  it('says when an action currently runs without approval', () => {
    state.rules.data = { data: [rule('workshop_order.create', { enabled: true, tier: 'AUTO' })] }
    render(<AgentRulesSettingsTab />)

    expect(row('workshop_order.create').getByText('Derzeit ohne Freigabe')).toBeInTheDocument()
  })

  it('disables the switches without the update permission', () => {
    state.canUpdate = false
    render(<AgentRulesSettingsTab />)

    expect(row('customer.create').getByRole('radio', { name: 'Nur Vorschlag' })).toBeDisabled()
  })

  it('shows the message when saving fails and keeps the old choice', () => {
    const failed = vi.spyOn(toast, 'error')
    state.mutate.mockImplementation((_variables, options: { onError: (error: unknown) => void }) => options.onError({}))
    render(<AgentRulesSettingsTab />)

    fireEvent.click(row('customer.create').getByRole('radio', { name: 'Nur Vorschlag' }))

    expect(failed).toHaveBeenCalledWith('Regel konnte nicht gespeichert werden')
    expect(row('customer.create').getByRole('radio', { name: 'Aus' })).toBeChecked()
  })

  it('names the actions and choices in English', async () => {
    await i18n.changeLanguage('en')
    await Promise.all([ensureNamespaceLoaded('settings'), ensureNamespaceLoaded('agent')])
    render(<AgentRulesSettingsTab />)

    expect(row('customer.create').getByText('Create customer')).toBeInTheDocument()
    expect(row('customer.create').getByRole('radio', { name: 'Propose only' })).toBeInTheDocument()
    await i18n.changeLanguage('de')
  })

  it('offers a retry when the rules cannot be loaded', () => {
    state.rules = { data: undefined, isError: true, refetch: vi.fn() }
    render(<AgentRulesSettingsTab />)

    expect(screen.getByText('Regeln konnten nicht geladen werden')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button'))
    expect(state.rules.refetch).toHaveBeenCalledTimes(1)
  })

  it('shows an empty state when there is nothing to set', () => {
    state.rules.data = { data: [] }
    render(<AgentRulesSettingsTab />)

    expect(screen.getByText('Keine einstellbaren Aktionen.')).toBeInTheDocument()
  })
})
