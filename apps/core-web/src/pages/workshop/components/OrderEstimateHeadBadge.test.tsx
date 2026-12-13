import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import * as estimateApi from '@/api/workshop-estimates'
import { registerGermanUiForTests } from '@/test/german-ui'
import { OrderEstimateHeadBadge } from './OrderEstimateHeadBadge'

registerGermanUiForTests()

const authRole = vi.hoisted(() => ({ role: 'SALES' as FixtureRole }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(authRole.role) }))
vi.mock('@/api/workshop-estimates', async () => {
  const actual = await vi.importActual<typeof import('@/api/workshop-estimates')>('@/api/workshop-estimates')
  return { ...actual, useWorkshopOrderEstimate: vi.fn() }
})

const mockEstimate = (data: unknown) =>
  (estimateApi.useWorkshopOrderEstimate as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ data })

const sent = (version: number) => ({ id: `v${version}`, version, status: 'SENT', valid_until: '2026-12-24T08:00:00.000Z' })

function Hash() {
  return <span data-testid="hash">{useLocation().hash}</span>
}

function renderBadge() {
  return render(
    <MemoryRouter>
      <OrderEstimateHeadBadge orderId="o1" />
      <Hash />
    </MemoryRouter>,
  )
}

describe('OrderEstimateHeadBadge (AUT-1939)', () => {
  beforeEach(() => {
    authRole.role = 'SALES'
  })
  afterEach(() => vi.clearAllMocks())

  it('shows number, latest version, state and validity, and links to that version', () => {
    mockEstimate({ estimate_number: 'KV-2026-0002', versions: [sent(1), sent(2)] })
    renderBadge()
    const badge = screen.getByTestId('order-estimate-head-badge')
    expect(badge).toHaveTextContent('KV-2026-0002')
    expect(badge).toHaveTextContent('KVA v2')
    expect(badge).toHaveTextContent('Kunde ausstehend')
    expect(badge).toHaveTextContent('gültig bis 24.12.2026')
    fireEvent.click(badge)
    expect(screen.getByTestId('hash')).toHaveTextContent('#estimate-version-2')
  })

  it('omits the validity for a draft', () => {
    mockEstimate({ estimate_number: 'KV-2026-0003', versions: [{ id: 'v1', version: 1, status: 'DRAFT', valid_until: null }] })
    renderBadge()
    expect(screen.getByTestId('order-estimate-head-badge')).toHaveTextContent('KVA v1 · Entwurf')
    expect(screen.getByTestId('order-estimate-head-badge')).not.toHaveTextContent('gültig bis')
  })

  it('renders nothing without an estimate', () => {
    mockEstimate(null)
    renderBadge()
    expect(screen.queryByTestId('order-estimate-head-badge')).toBeNull()
  })

  it('renders nothing for a role that does not manage estimates', () => {
    authRole.role = 'TECH'
    mockEstimate({ estimate_number: 'KV-2026-0002', versions: [sent(1)] })
    renderBadge()
    expect(screen.queryByTestId('order-estimate-head-badge')).toBeNull()
  })
})
