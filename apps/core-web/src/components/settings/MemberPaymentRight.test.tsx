import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { TenantMember } from '@/api/tenant-members'
import deSettings from '../../../../../locales/de/settings.json'
import { MemberPaymentRight } from './MemberPaymentRight'

const update = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  isPending: false,
  data: undefined as { canCollectPayment: boolean } | undefined,
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('@/api/tenant-members', () => ({ useUpdateTenantMember: () => update }))
vi.mock('sonner', () => ({ toast }))

const member = (role: TenantMember['role'], isActive = true) =>
  ({ id: 'm-1', role, isActive, canCollectPayment: false }) as TenantMember
const name = { name: deSettings.team.sheet.payments.label }

describe('MemberPaymentRight', () => {
  afterEach(() => {
    vi.clearAllMocks()
    update.data = undefined
  })

  it('saves the right of a sales member', async () => {
    update.mutateAsync.mockResolvedValue({ canCollectPayment: true })
    render(<MemberPaymentRight member={member('SALES')} locked={false} />)

    fireEvent.click(screen.getByRole('checkbox', name))

    expect(update.mutateAsync).toHaveBeenCalledWith({ id: 'm-1', data: { canCollectPayment: true } })
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(deSettings.team.sheet.payments.saved))
  })

  it('shows the saved answer over the member the sheet was opened with', () => {
    update.data = { canCollectPayment: true }
    render(<MemberPaymentRight member={member('SALES')} locked={false} />)

    expect(screen.getByRole('checkbox', name)).toBeChecked()
  })

  it('shows the error when saving fails', async () => {
    update.mutateAsync.mockRejectedValue(new Error('nope'))
    render(<MemberPaymentRight member={member('SALES')} locked={false} />)

    fireEvent.click(screen.getByRole('checkbox', name))

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(screen.getByRole('checkbox', name)).not.toBeChecked()
  })

  it.each(['OWNER', 'ADMIN', 'TECH', 'ACCOUNTING'] as const)('renders nothing for %s', (role) => {
    const { container } = render(<MemberPaymentRight member={member(role)} locked={false} />)

    expect(container).toBeEmptyDOMElement()
  })

  it('is disabled for a deactivated member', () => {
    render(<MemberPaymentRight member={member('SALES', false)} locked={false} />)

    expect(screen.getByRole('checkbox', name)).toBeDisabled()
  })
})
