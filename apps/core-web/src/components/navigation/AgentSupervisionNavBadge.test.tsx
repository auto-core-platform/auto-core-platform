import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { AgentSupervisionNavBadge } from './AgentSupervisionNavBadge'

const summary = vi.hoisted(() => ({ data: undefined as { count: number; expires_today_count: number } | undefined }))
vi.mock('@/api/agent-supervision-triage', () => ({ useAgentSupervisionSummary: () => ({ data: summary.data }) }))

registerGermanUiForTests()
afterEach(cleanup)

describe('AgentSupervisionNavBadge', () => {
  it('WHEN entries are open and none expires today THEN the count is shown neutral', () => {
    summary.data = { count: 12, expires_today_count: 0 }
    render(<AgentSupervisionNavBadge />)
    const badge = screen.getByLabelText('12 offene Agenten-Einträge')
    expect(badge.textContent).toBe('12')
    expect(badge.dataset.expiring).toBe('false')
  })

  it('WHEN one entry expires today THEN the badge is red and says so', () => {
    summary.data = { count: 1, expires_today_count: 1 }
    render(<AgentSupervisionNavBadge />)
    const badge = screen.getByLabelText('1 offener Agenten-Eintrag, läuft heute ab')
    expect(badge.dataset.expiring).toBe('true')
    expect(badge.className).toContain('bg-destructive')
  })

  it.each([{ count: 0, expires_today_count: 0 }, undefined])('WHEN nothing is open (%j) THEN nothing is rendered', (data) => {
    summary.data = data
    expect(render(<AgentSupervisionNavBadge />).container.textContent).toBe('')
  })
})
