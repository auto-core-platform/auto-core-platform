import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import * as React from 'react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deSettings from '../../../../../locales/de/settings.json'
import { SettingsScopeNote } from './settings-scope-note'

const { state } = vi.hoisted(() => ({
  state: {
    activeSiteId: 'site-graz' as string | null,
    sites: [
      { id: 'site-wien', name: 'Wien Werkstatt' },
      { id: 'site-graz', name: 'Graz Workshop' },
    ],
    mutate: vi.fn(),
  },
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ data: { activeSiteId: state.activeSiteId } }),
}))
vi.mock('@/api/sites', () => ({
  useMySites: () => ({ data: state.sites }),
  useSetActiveSite: () => ({ mutate: state.mutate, isPending: false }),
}))
vi.mock('@/components/ui/select', () => ({
  Select: ({ value, onValueChange, children }: { value: string; onValueChange: (v: string) => void; children: React.ReactNode }) => (
    <select aria-label={deSettings.scopeNote.switchAria} value={value} onChange={(event) => onValueChange(event.target.value)}>
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => <option value={value}>{children}</option>,
}))

describe('SettingsScopeNote (AUT-2155)', () => {
  beforeEach(() => {
    state.activeSiteId = 'site-graz'
    state.sites = [
      { id: 'site-wien', name: 'Wien Werkstatt' },
      { id: 'site-graz', name: 'Graz Workshop' },
    ]
    state.mutate.mockReset()
  })
  afterEach(cleanup)

  it('names the active site on site-scoped sections and offers a switcher', () => {
    render(<SettingsScopeNote section='hours' />)

    expect(screen.getByText(deSettings.scopeNote.site)).toBeInTheDocument()
    const switcher = screen.getByLabelText(deSettings.scopeNote.switchAria)
    expect(switcher).toHaveValue('site-graz')
    expect(screen.getByRole('option', { name: 'Graz Workshop' })).toBeInTheDocument()
  })

  it('switches the active site from the switcher', () => {
    render(<SettingsScopeNote section='bays' />)

    fireEvent.change(screen.getByLabelText(deSettings.scopeNote.switchAria), { target: { value: 'site-wien' } })

    expect(state.mutate).toHaveBeenCalledWith('site-wien', expect.objectContaining({ onError: expect.any(Function) }))
  })

  it('shows a toast when switching fails', () => {
    render(<SettingsScopeNote section='locations' />)
    fireEvent.change(screen.getByLabelText(deSettings.scopeNote.switchAria), { target: { value: 'site-wien' } })

    const options = state.mutate.mock.calls[0][1] as { onError: (error: unknown) => void }
    options.onError(undefined)

    expect(toast.error).toHaveBeenCalledWith(deSettings.scopeNote.switchFailed)
  })

  it('shows the plain site name when the tenant has a single site', () => {
    state.sites = [{ id: 'site-graz', name: 'Graz Workshop' }]
    render(<SettingsScopeNote section='hours' />)

    expect(screen.getByText('Graz Workshop')).toBeInTheDocument()
    expect(screen.queryByLabelText(deSettings.scopeNote.switchAria)).not.toBeInTheDocument()
  })

  it('renders nothing while the active site is unknown (empty state)', () => {
    state.activeSiteId = null
    render(<SettingsScopeNote section='hours' />)

    expect(screen.queryByTestId('settings-scope-note')).not.toBeInTheDocument()
  })

  it.each(['brands', 'labor'] as const)('says %s apply to all sites', (section) => {
    render(<SettingsScopeNote section={section} />)

    expect(screen.getByText(deSettings.scopeNote.tenant)).toBeInTheDocument()
    expect(screen.queryByLabelText(deSettings.scopeNote.switchAria)).not.toBeInTheDocument()
  })

  it('renders nothing on sections without a site or tenant scope', () => {
    render(<SettingsScopeNote section='finance' />)

    expect(screen.queryByTestId('settings-scope-note')).not.toBeInTheDocument()
  })
})
