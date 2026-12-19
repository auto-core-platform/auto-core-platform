import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import deSettings from '../../../../../locales/de/settings.json'
import { AuditIntegrityStatus } from './AuditIntegrityStatus'

const state = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))
vi.mock('@/api/audit-integrity', () => ({ useAuditIntegrity: () => state.value }))

const base = { checkedAt: '2026-12-14T10:00:00.000Z', retentionYears: 7, anchorStatus: 'OK', anchoredAt: '2026-12-14T09:00:00.000Z' }

afterEach(cleanup)

describe('AuditIntegrityStatus (AUT-2197, AUT-2456)', () => {
  it('shows no text for an OK result, only the info icon', () => {
    state.value = { isLoading: false, isError: false, data: { ...base, status: 'OK', checkedEntries: 193, firstBrokenIndex: null } }
    render(<AuditIntegrityStatus />)

    const panel = screen.getByTestId('audit-integrity')
    expect(panel).toHaveAttribute('data-status', 'OK')
    expect(panel).toHaveTextContent('')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: deSettings.auditLogs.integrity.hintLabel })).toBeInTheDocument()
  })

  it('announces a broken chain as exactly one alert line with the first broken entry', () => {
    state.value = { isLoading: false, isError: false, data: { ...base, status: 'BROKEN', checkedEntries: 4, firstBrokenIndex: 5 } }
    render(<AuditIntegrityStatus />)

    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(screen.getByRole('alert')).toHaveTextContent(deSettings.auditLogs.integrity.broken.replace('{{index}}', '5'))
  })

  it('announces a chain that deviates from its external anchor as one alert (AUT-2668)', () => {
    state.value = { isLoading: false, isError: false, data: { ...base, status: 'OK', checkedEntries: 4, firstBrokenIndex: null, anchorStatus: 'MISMATCH' } }
    render(<AuditIntegrityStatus />)

    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(screen.getByRole('alert')).toHaveTextContent(deSettings.auditLogs.integrity.anchorMismatch)
    expect(screen.getByTestId('audit-integrity')).toHaveAttribute('data-status', 'ANCHOR_MISMATCH')
  })

  it.each(['NONE', 'UNAVAILABLE'])('shows no text while the anchor is %s', (anchorStatus) => {
    state.value = { isLoading: false, isError: false, data: { ...base, status: 'OK', checkedEntries: 4, firstBrokenIndex: null, anchorStatus } }
    render(<AuditIntegrityStatus />)

    expect(screen.getByTestId('audit-integrity')).toHaveTextContent('')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows one message when the check fails', () => {
    state.value = { isLoading: false, isError: true, data: undefined }
    render(<AuditIntegrityStatus />)

    expect(screen.getByRole('status')).toHaveTextContent(deSettings.auditLogs.integrity.unavailable)
    expect(screen.getByTestId('audit-integrity')).toHaveAttribute('data-status', 'error')
  })

  it.each([
    ['loading', { isLoading: true, isError: false, data: undefined }],
    ['unchecked', { isLoading: false, isError: false, data: { ...base, checkedAt: null, status: 'UNCHECKED', checkedEntries: 0, firstBrokenIndex: null } }],
  ])('shows no text while the check is %s', (_name, value) => {
    state.value = value
    render(<AuditIntegrityStatus />)

    expect(screen.getByTestId('audit-integrity')).toHaveTextContent('')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})
