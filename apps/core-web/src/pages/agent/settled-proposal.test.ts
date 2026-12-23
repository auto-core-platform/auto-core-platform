import { describe, expect, it } from 'vitest'
import type { TFunction } from 'i18next'

import type { AgentProposal } from '@/api/agent-proposals'
import deAgent from '../../../../../locales/de/agent.json'
import { describeSettledProposal } from './settled-proposal'

const t = ((key: string, values?: Record<string, string>) => {
  const template = key
    .split('.')
    .reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], deAgent)
  return String(template).replace(/\{\{(\w+)\}\}/g, (_m, name: string) => values?.[name] ?? '')
}) as unknown as TFunction<'agent'>

const make = (overrides: Partial<AgentProposal>): AgentProposal =>
  ({
    id: 'p1',
    status: 'PENDING',
    expires_at: '2026-12-01T10:00:00.000Z',
    decided_by_name: null,
    reason: null,
    reason_code: null,
    ...overrides,
  }) as AgentProposal

type Localize = Parameters<typeof describeSettledProposal>[2]
type Row = [string, Partial<AgentProposal>, Localize, RegExp]

const none: Localize = () => null
const LONG = 'x'.repeat(200)

describe('describeSettledProposal (AUT-2787)', () => {
  const rows: Row[] = [
    ['foreign rejection names person and reason', { status: 'REJECTED', decided_by_name: 'Erika Muster', reason: 'Zu teuer' }, none, /^Bereits abgelehnt von Erika Muster – Grund: Zu teuer$/],
    ['rejection without person and reason', { status: 'REJECTED' }, none, /^Bereits abgelehnt$/],
    ['long rejection reason is shortened', { status: 'REJECTED', reason: LONG }, none, /^Bereits abgelehnt – Grund: x{79}…$/],
    ['approved proposal', { status: 'APPROVED', decided_by_name: 'Max' }, none, /^Bereits genehmigt von Max$/],
    ['manual completion names the person', { status: 'EXECUTED', tier: 'HUMAN_ONLY', decided_by_name: 'Max' }, none, /^Bereits manuell erledigt von Max$/],
    ['manual completion without a name', { status: 'EXECUTED', tier: 'HUMAN_ONLY' }, none, /^Bereits manuell erledigt$/],
    ['expired proposal', { status: 'EXPIRED' }, none, /^Abgelaufen am .*2026/],
    ['failed without known reason is neutral', { status: 'FAILED', reason: 'Unsupported action type for automatic execution: x' }, none, /^Ausführung fehlgeschlagen$/],
    ['failed with a localized reason', { status: 'FAILED', reason_code: 'AGENT_PROPOSAL_TARGET_CHANGED' }, () => 'Auftrag geändert', /^Auftrag geändert$/],
  ]

  it.each(rows)('%s', (_label, overrides, localize, expected) => {
    expect(describeSettledProposal(make(overrides), t, localize)).toMatch(expected)
  })

  it('returns null while the proposal is pending', () => {
    expect(describeSettledProposal(make({}), t, none)).toBeNull()
  })
})
