import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import deSettings from '../../../../../locales/de/settings.json'
import { AuditIntegrityStatus } from './AuditIntegrityStatus'

const state = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))
vi.mock('@/api/audit-integrity', () => ({ useAuditIntegrity: () => state.value }))

const base = { checkedAt: '2026-12-14T10:00:00.000Z', retentionYears: 7 }

afterEach(cleanup)

describe('AuditIntegrityStatus (AUT-2197)', () => {
  it('shows the OK result with entry count and retention', () => {
    state.value = { isLoading: false, isError: false, data: { ...base, status: 'OK', checkedEntries: 193, firstBrokenIndex: null } }
    render(<AuditIntegrityStatus timezone="Europe/Vienna" />)

    expect(screen.getByRole('status')).toHaveTextContent(deSettings.auditLogs.integrity.ok.replace('{{count}}', '193'))
    expect(screen.getByText(deSettings.auditLogs.integrity.retention.replace('{{years}}', '7'))).toBeInTheDocument()
    expect(screen.getByTestId('audit-integrity')).toHaveAttribute('data-status', 'OK')
  })

  it('announces a broken chain as an alert with the first broken entry', () => {
    state.value = { isLoading: false, isError: false, data: { ...base, status: 'BROKEN', checkedEntries: 4, firstBrokenIndex: 5 } }
    render(<AuditIntegrityStatus timezone="Europe/Vienna" />)

    expect(screen.getByRole('alert')).toHaveTextContent(deSettings.auditLogs.integrity.broken.replace('{{index}}', '5'))
  })

  it('shows an error message when the check fails and a hint for retention', () => {
    state.value = { isLoading: false, isError: true, data: undefined }
    render(<AuditIntegrityStatus timezone="Europe/Vienna" />)

    expect(screen.getByRole('status')).toHaveTextContent(deSettings.auditLogs.integrity.unavailable)
    expect(screen.getByRole('button', { name: deSettings.auditLogs.integrity.hintLabel })).toBeInTheDocument()
    expect(screen.getByTestId('audit-integrity')).toHaveAttribute('data-status', 'error')
    expect(screen.getByTestId('audit-integrity').querySelector('.text-success')).toBeNull()
  })

  it('shows a loading message while the check runs', () => {
    state.value = { isLoading: true, isError: false, data: undefined }
    render(<AuditIntegrityStatus timezone="Europe/Vienna" />)

    expect(screen.getByRole('status')).toHaveTextContent(deSettings.auditLogs.integrity.checking)
    expect(screen.getByTestId('audit-integrity').querySelector('.text-success')).toBeNull()
  })

  it('shows the checking state, not a verified one, while no check ran yet', () => {
    state.value = { isLoading: false, isError: false, data: { ...base, checkedAt: null, status: 'UNCHECKED', checkedEntries: 0, firstBrokenIndex: null } }
    render(<AuditIntegrityStatus timezone="Europe/Vienna" />)

    expect(screen.getByRole('status')).toHaveTextContent(deSettings.auditLogs.integrity.checking)
    expect(screen.getByTestId('audit-integrity').querySelector('.text-success')).toBeNull()
  })
})
