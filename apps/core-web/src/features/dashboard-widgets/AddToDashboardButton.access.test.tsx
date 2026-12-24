import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { NO_ACCESS, type Access } from '@/access/access'
import { accessForRole } from '@/access/test-access'
import { DashboardWidgetsProvider } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { AddToDashboardButton } from './AddToDashboardButton'
import { dashboardWidgetSourcesByKey } from './sources'

const mocks = vi.hoisted(() => ({ access: null as unknown as Access }))
vi.mock('@/access/use-access', () => ({ useAccess: () => mocks.access }))

const renderButton = (sourceKey: string) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <DashboardWidgetsProvider userKey="test-user">
          <AddToDashboardButton source={dashboardWidgetSourcesByKey[sourceKey]} />
        </DashboardWidgetsProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )

const NEW_BUTTON_SOURCES = ['invoices', 'pickerl-due', 'gewaehrleistung-due', 'credit-notes', 'estimates', 'stock-transfers']

describe('AddToDashboardButton read permission (AUT-2865)', () => {
  it.each(NEW_BUTTON_SOURCES)('WHEN the member may read the %s list THEN the button shows', (sourceKey) => {
    mocks.access = accessForRole('ADMIN')
    renderButton(sourceKey)
    expect(screen.getByRole('button', { name: 'Zum Dashboard hinzufügen' })).toBeInTheDocument()
  })

  it.each(NEW_BUTTON_SOURCES)('WHEN the member may not read the %s list THEN there is no button', (sourceKey) => {
    mocks.access = NO_ACCESS
    renderButton(sourceKey)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
