import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import type { AuditLog } from '@/api/audit'
import { AuditEntityCell } from './AuditEntityCell'

const base = { id: 'a', entityType: 'Customer', entityId: '2d2b0d18-9034-4c1e', action: 'UPDATE', before: null, after: { first_name: 'Anna', last_name: 'Huber' } } as unknown as AuditLog

function renderCell(log: AuditLog) {
  return render(
    <MemoryRouter>
      <AuditEntityCell log={log} />
    </MemoryRouter>,
  )
}

describe('AuditEntityCell', () => {
  afterEach(cleanup)

  it('shows the name as link to the record with the short id below', () => {
    renderCell(base)
    expect(screen.getByRole('link', { name: 'Anna Huber' })).toHaveAttribute('href', '/customers/2d2b0d18-9034-4c1e')
    expect(screen.getByText('2d2b0d18')).toBeInTheDocument()
  })

  it('shows the name of a DELETE row without link and without repeating the status', () => {
    renderCell({ ...base, action: 'DELETE', entityDeleted: true, before: base.after, after: null } as AuditLog)
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.getByText('Anna Huber')).toBeInTheDocument()
    expect(screen.queryByText(/gelöscht/)).toBeNull()
  })

  it('shows an UPDATE row of a record deleted elsewhere without link and with the marker', () => {
    renderCell({ ...base, entityDeleted: true } as AuditLog)
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.getByText(/Anna Huber \(gelöscht\)/)).toBeInTheDocument()
  })

  it('falls back to the id for types without snapshot label or route', () => {
    renderCell({ ...base, entityType: 'ImportJob', after: null } as AuditLog)
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.getByText('2d2b0d18-9034-4c1e')).toBeInTheDocument()
  })
})
