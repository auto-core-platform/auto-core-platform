import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import deCommon from '../../../../../locales/de/common.json'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { AuditHistoryLink } from './AuditHistoryLink'

const state = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'ACCOUNTING' | 'SALES' | 'TECH' }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(state.role) }
})

function PaletteProbe() {
  const items = useCurrentRecordActions({ entity: 'invoice', id: 'inv-1' })
  return <ul>{items.map((item) => <li key={item.id} data-testid="palette-item">{item.id}</li>)}</ul>
}

function renderLink() {
  return render(
    <MemoryRouter>
      <AuditHistoryLink record="invoice" id="inv-1" />
      <PaletteProbe />
    </MemoryRouter>,
  )
}

describe('AuditHistoryLink', () => {
  afterEach(cleanup)

  it('links to the audit log filtered to the record for audit.read', () => {
    state.role = 'ADMIN'
    renderLink()
    expect(screen.getByRole('link', { name: deCommon.actions.auditHistory })).toHaveAttribute(
      'href',
      '/settings/audit-logs?filter_entityType=Invoice&filter_entityId=inv-1',
    )
  })

  it('offers the same action in Cmd+K for audit.read', () => {
    state.role = 'ADMIN'
    renderLink()
    expect(screen.getByTestId('palette-item')).toHaveTextContent('invoice.auditHistory')
  })

  it.each(['ACCOUNTING', 'SALES', 'TECH'] as const)('renders nothing for %s without audit.read', (role) => {
    state.role = role
    renderLink()
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.queryByTestId('palette-item')).toBeNull()
  })
})
