import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { Access } from '@/access/access'
import { getGlobalSearchQuickActionSections } from '@/components/global-search/global-search-quick-actions-data'
import { registerGermanUiForTests } from '@/test/german-ui'
import { DashboardNewOrderAction } from './DashboardNewOrderAction'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({ access: null as Access | null }))
vi.mock('@/access/use-access', () => ({ useAccess: () => mocks.access }))

afterEach(cleanup)

function renderAs(role: Parameters<typeof accessForRole>[0]) {
  mocks.access = accessForRole(role)
  render(
    <MemoryRouter>
      <DashboardNewOrderAction />
    </MemoryRouter>,
  )
}

function paletteEntry(role: Parameters<typeof accessForRole>[0]) {
  return getGlobalSearchQuickActionSections(null, accessForRole(role))
    .flatMap((section) => section.items)
    .find((item) => item.label === 'Neuer Auftrag')
}

describe('DashboardNewOrderAction', () => {
  it('offers "Neuer Auftrag" to a service advisor as a link to the intake', () => {
    renderAs('SALES')
    expect(screen.getByRole('link', { name: 'Neuer Auftrag' })).toHaveAttribute('href', '/workshop/intake')
  })

  it('opens the same flow as the Cmd+K entry', () => {
    renderAs('SALES')
    expect(screen.getByRole('link', { name: 'Neuer Auftrag' })).toHaveAttribute('href', paletteEntry('SALES')?.href)
  })

  it.each(['ACCOUNTING', 'TECH', null] as const)('offers no entry on the dashboard and none in Cmd+K for %s', (role) => {
    renderAs(role)
    expect(screen.queryByRole('link', { name: 'Neuer Auftrag' })).not.toBeInTheDocument()
    expect(paletteEntry(role)).toBeUndefined()
  })
})
