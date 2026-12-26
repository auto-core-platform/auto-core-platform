import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { TenantApiKey } from '@/api/api-keys'
import type { TenantMember } from '@/api/tenant-members'
import { changeUiLanguage } from '@/lib/i18n'
import deSettings from '../../../../../locales/de/settings.json'
import { MemberApiKeysNotice } from './MemberApiKeysNotice'

const state = vi.hoisted(() => ({
  keys: [] as unknown[],
  error: null as Error | null,
  permissions: new Set<string>(),
}))

vi.mock('@/access/use-access', () => ({ useAccess: () => ({ ready: true, permissions: state.permissions }) }))
vi.mock('@/api/api-keys', () => ({
  useTenantApiKeys: () => ({ data: state.error ? undefined : { data: state.keys }, error: state.error }),
}))

const key = (createdByUserId: string, status: TenantApiKey['status']) => ({ createdByUserId, status })
const member = (isActive: boolean) => ({ userId: 'user-leaver', isActive }) as TenantMember

function renderNotice(isActive = false) {
  render(
    <MemoryRouter>
      <MemberApiKeysNotice member={member(isActive)} />
    </MemoryRouter>,
  )
}

describe('MemberApiKeysNotice (AUT-3522)', () => {
  beforeEach(() => {
    state.keys = [key('user-leaver', 'ACTIVE'), key('user-leaver', 'ACTIVE'), key('user-leaver', 'REVOKED'), key('user-other', 'ACTIVE')]
    state.error = null
    state.permissions = new Set(['api_key.read'])
  })
  afterEach(cleanup)

  it('names the active keys of a locked person and links to the list', () => {
    renderNotice()

    expect(screen.getByRole('status')).toHaveTextContent('Diese Person hat 2 aktive API-Schlüssel angelegt.')
    expect(screen.getByRole('link', { name: deSettings.team.sheet.apiKeys.review })).toHaveAttribute('href', '/settings/api-keys')
  })

  it('uses the singular for one key and speaks English', async () => {
    state.keys = [key('user-leaver', 'ACTIVE')]
    await changeUiLanguage('en')
    renderNotice()

    expect(screen.getByRole('status')).toHaveTextContent('This person created 1 active API key.')
    await changeUiLanguage('de')
  })

  it('stays silent when the person has no active key', () => {
    state.keys = [key('user-leaver', 'EXPIRED'), key('user-other', 'ACTIVE')]
    renderNotice()

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('says so when the keys cannot be checked, and still links to the list', () => {
    state.error = new Error('boom')
    renderNotice()

    expect(screen.getByRole('status')).toHaveTextContent(deSettings.team.sheet.apiKeys.loadFailed)
    expect(screen.getByRole('link', { name: deSettings.team.sheet.apiKeys.review })).toBeInTheDocument()
  })

  it('shows nothing for an active member', () => {
    renderNotice(true)

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('shows nothing without the right to read API keys', () => {
    state.permissions = new Set()
    renderNotice()

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})
