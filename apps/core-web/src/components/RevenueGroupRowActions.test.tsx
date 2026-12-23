import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { RevenueGroupRowActions, SetDefaultRevenueGroupButton } from './RevenueGroupRowActions'
import type { RevenueGroup } from '@/api/types'
import deSettings from '../../../../locales/de/settings.json'

const update = vi.hoisted(() => vi.fn())
const access = vi.hoisted(() => ({ role: 'ADMIN' as string }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(access.role as never) }
})
vi.mock('@/api/useFinance', () => ({
  useUpdateRevenueGroup: () => ({ mutateAsync: update, isPending: false }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const rg = deSettings.revenueGroups
const group = (over: Partial<RevenueGroup> = {}): RevenueGroup => ({
  id: 2,
  name: 'Parts',
  tax_rate: 20,
  account_number: '4000',
  is_default: false,
  is_active: true,
  catalog_item_count: 12,
  margin_rule_count: 2,
  ...over,
})
const label = (key: string, name = 'Parts') => key.replace('{{name}}', name)

describe('RevenueGroupRowActions (AUT-2169)', () => {
  afterEach(() => {
    cleanup()
    update.mockReset()
    access.role = 'ADMIN'
  })

  it('renders no actions without the update right (role matrix: TECH)', () => {
    access.role = 'TECH'
    render(<RevenueGroupRowActions group={group()} />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('saves the corrected account number', async () => {
    update.mockResolvedValue({})
    render(<RevenueGroupRowActions group={group()} />)
    fireEvent.click(screen.getByRole('button', { name: label(rg.table.editAria) }))
    fireEvent.change(screen.getByLabelText(rg.addDialog.accountNumber), { target: { value: '4010' } })
    fireEvent.click(screen.getByRole('button', { name: rg.editDialog.save }))
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({ id: 2, name: 'Parts', account_number: '4010' }),
    )
  })

  it('keeps the dialog open and shows an alert when saving fails', async () => {
    update.mockRejectedValue(Object.assign(new Error('x'), { status: 409 }))
    render(<RevenueGroupRowActions group={group()} />)
    fireEvent.click(screen.getByRole('button', { name: label(rg.table.editAria) }))
    fireEvent.click(screen.getByRole('button', { name: rg.editDialog.save }))
    expect(await screen.findByRole('alert')).not.toBeEmpty()
    expect(screen.getByRole('button', { name: rg.editDialog.save })).toBeInTheDocument()
  })

  it('names the usage before deactivating', async () => {
    update.mockResolvedValue({})
    render(<RevenueGroupRowActions group={group()} />)
    fireEvent.click(screen.getByRole('button', { name: label(rg.table.deactivateAria) }))
    expect(screen.getByText(/12 Artikel und 2 Margenregeln/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: rg.deactivate.confirm }))
    await waitFor(() => expect(update).toHaveBeenCalledWith({ id: 2, is_active: false }))
  })

  it('offers no deactivation for the default group', () => {
    render(<RevenueGroupRowActions group={group({ is_default: true })} />)
    expect(screen.queryByRole('button', { name: label(rg.table.deactivateAria) })).not.toBeInTheDocument()
  })

  it('reactivates an inactive group in one click', async () => {
    update.mockResolvedValue({})
    render(<RevenueGroupRowActions group={group({ is_active: false })} />)
    fireEvent.click(screen.getByRole('button', { name: rg.table.activate }))
    await waitFor(() => expect(update).toHaveBeenCalledWith({ id: 2, is_active: true }))
  })
})

describe('SetDefaultRevenueGroupButton (AUT-3465)', () => {
  afterEach(() => {
    cleanup()
    update.mockReset()
    vi.mocked(toast.success).mockReset()
    vi.mocked(toast.error).mockReset()
    access.role = 'ADMIN'
  })
  const button = () => screen.queryByRole('button', { name: label(rg.table.setDefaultAria) })

  it('sets the group as default', async () => {
    update.mockResolvedValue({})
    render(<SetDefaultRevenueGroupButton group={group()} />)
    fireEvent.click(button()!)
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(rg.toast.defaultSet))
    expect(update).toHaveBeenCalledWith({ id: 2, is_default: true })
  })

  it('reports a failed switch', async () => {
    update.mockRejectedValue(Object.assign(new Error('x'), { status: 409 }))
    render(<SetDefaultRevenueGroupButton group={group()} />)
    fireEvent.click(button()!)
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('shows only the fallback for an inactive group or without the update right (TECH)', () => {
    const { rerender } = render(<SetDefaultRevenueGroupButton group={group({ is_active: false })} fallback="-" />)
    expect(button()).not.toBeInTheDocument()
    access.role = 'TECH'
    rerender(<SetDefaultRevenueGroupButton group={group()} fallback="-" />)
    expect(button()).not.toBeInTheDocument()
    expect(screen.getByText('-')).toBeInTheDocument()
  })
})
