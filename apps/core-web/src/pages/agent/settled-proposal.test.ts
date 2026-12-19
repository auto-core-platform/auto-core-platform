import { describe, expect, it } from 'vitest'
import type { TFunction } from 'i18next'

import type { AgentProposal } from '@/api/agent-proposals'
import deAgent from '../../../../../locales/de/agent.json'
import { describeSettledProposal } from './settled-proposal'

const interpolate = (key: string, values?: Record<string, string>): string => {
  const template = key
    .split('.')
    .reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], deAgent)
  return String(template).replace(/\{\{(\w+)\}\}/g, (_m, name: string) => values?.[name] ?? '')
}
const t = ((key: string, values?: Record<string, string>) =>
  interpolate(key, values)) as unknown as TFunction<'agent'>
const localize = () => null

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

describe('describeSettledProposal (AUT-2787)', () => {
  it('names person, decision and reason for a foreign rejection', () => {
    expect(
      describeSettledProposal(
        make({ status: 'REJECTED', decided_by_name: 'Erika Muster', reason: 'Zu teuer' }),
        t,
        localize,
      ),
    ).toBe('Bereits abgelehnt von Erika Muster – Grund: Zu teuer')
  })

  it('omits person and reason when unknown', () => {
    expect(describeSettledProposal(make({ status: 'REJECTED' }), t, localize)).toBe(
      'Bereits abgelehnt',
    )
  })

  it('reports an approved proposal', () => {
    expect(
      describeSettledProposal(make({ status: 'APPROVED', decided_by_name: 'Max' }), t, localize),
    ).toBe('Bereits genehmigt von Max')
  })

  it('reports the expiry date', () => {
    expect(describeSettledProposal(make({ status: 'EXPIRED' }), t, localize)).toMatch(
      /^Abgelaufen am .*2026/,
    )
  })

  it('falls back to the changed-data text for a failed proposal', () => {
    expect(describeSettledProposal(make({ status: 'FAILED' }), t, localize)).toBe(
      'Kundendaten wurden inzwischen geändert',
    )
  })

  it('uses the localized reason of a failed proposal', () => {
    expect(describeSettledProposal(make({ status: 'FAILED' }), t, () => 'Grund X')).toBe('Grund X')
  })

  it('returns null while the proposal is pending', () => {
    expect(describeSettledProposal(make({}), t, localize)).toBeNull()
  })
})
