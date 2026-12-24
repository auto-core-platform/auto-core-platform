import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { AgentRulesLink } from './AgentRulesLink'

const state = vi.hoisted(() => ({ allowed: true }))

vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => ({}) }))
vi.mock('@/access/access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/access/access')>()),
  can: () => state.allowed,
}))

beforeAll(async () => {
  await i18n.changeLanguage('de')
  await ensureNamespaceLoaded('agent')
})

const renderLink = () => render(<MemoryRouter><AgentRulesLink /></MemoryRouter>)

describe('AgentRulesLink', () => {
  it('links to the rules page for a role that may read them', () => {
    state.allowed = true
    renderLink()

    expect(screen.getByRole('link', { name: 'Was darf der Assistent?' })).toHaveAttribute('href', '/settings/assistant')
  })

  it('shows nothing to a role that may not', () => {
    state.allowed = false
    renderLink()

    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})
