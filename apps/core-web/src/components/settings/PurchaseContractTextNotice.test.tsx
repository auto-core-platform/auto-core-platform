import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import deSettings from '../../../../../locales/de/settings.json'
import { PurchaseContractTextNotice } from './PurchaseContractTextNotice'

const mocks = vi.hoisted(() => ({ role: 'OWNER', confirmed: false }))

vi.mock('@/auth/AuthProvider', () => ({ useOptionalAuth: () => ({ claims: { role: mocks.role } }) }))
vi.mock('@/api/vehicle-purchase-contract', () => ({
  usePurchaseContractText: () => ({ data: { version: '2026-12-v1', lawyer_confirmed: mocks.confirmed } }),
}))

describe('PurchaseContractTextNotice (AUT-4509)', () => {
  beforeEach(() => {
    mocks.role = 'OWNER'
    mocks.confirmed = false
  })

  it('tells the owner that no lawyer has confirmed the text version', () => {
    render(<PurchaseContractTextNotice />)

    expect(screen.getByRole('note')).toHaveTextContent(deSettings.purchaseContractText.title)
    expect(screen.getByRole('note')).toHaveTextContent('2026-12-v1')
  })

  it.each([
    ['an admin', 'ADMIN', false],
    ['a confirmed text', 'OWNER', true],
  ])('shows nothing for %s', (_label, role, confirmed) => {
    mocks.role = role
    mocks.confirmed = confirmed
    render(<PurchaseContractTextNotice />)

    expect(screen.queryByRole('note')).toBeNull()
  })
})
