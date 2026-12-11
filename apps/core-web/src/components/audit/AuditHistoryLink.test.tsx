import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import deCommon from '../../../../../locales/de/common.json'
import { AuditHistoryLink } from './AuditHistoryLink'

const state = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'ACCOUNTING' | 'SALES' | 'TECH' }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(state.role) }
})

function renderLink() {
  return render(
    <MemoryRouter>
      <AuditHistoryLink entityType="Invoice" entityId="inv-1" />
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
      '/settings/audit-logs?auditEntityType=Invoice&auditEntityId=inv-1',
    )
  })

  it.each(['ACCOUNTING', 'SALES', 'TECH'] as const)('renders nothing for %s without audit.read', (role) => {
    state.role = role
    renderLink()
    expect(screen.queryByRole('link')).toBeNull()
  })
})
