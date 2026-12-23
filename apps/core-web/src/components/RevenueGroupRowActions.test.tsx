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
const profiles = vi.hoisted(() => ({
  data: [] as unknown[],
  isError: false,
  isLoading: false,
  ids: ['le-1'],
  failedIds: [] as string[],
  save: vi.fn(),
  invalidate: vi.fn(),
}))
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: profiles.invalidate }) }))
vi.mock('@/api/site-admin', () => ({
  siteAdminKeys: { accountingProfiles: () => ['accounting-profile'] },
  useLegalEntities: ({ enabled }: { enabled: boolean }) => ({
    data: enabled ? profiles.ids.map((id) => ({ id, name: id === 'le-1' ? 'Nord' : 'Süd', is_active: true })) : undefined,
    isLoading: false,
    isError: false,
  }),
  useAccountingProfiles: (ids: string[]) =>
    ids.map((id, i) => ({
      data: profiles.data[i],
      isLoading: profiles.isLoading,
      isError: profiles.isError || profiles.failedIds.includes(id),
    })),
  useUpdateAccountingProfile: () => ({ mutateAsync: profiles.save, isPending: false }),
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
    profiles.save.mockReset()
    profiles.invalidate.mockReset()
    Object.assign(profiles, { data: [], isError: false, isLoading: false, ids: ['le-1'], failedIds: [] })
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

describe('account change and accounting profile (AUT-3466)', () => {
  const profile = {
    version: 3,
    mapping_rules: [
      {
        sourceCategoryKey: 'revenue_group:2',
        sourceCategoryLabel: 'Parts',
        taxMode: 'STANDARD',
        taxRate: '20.00',
        revenueAccount: '4000',
        taxTreatment: 'automatic',
      },
    ],
  }
  const applyLabel = rg.profileSync.apply.replace('{{names}}', 'Nord (Profil 4000)')
  const changeAccount = () => {
    render(<RevenueGroupRowActions group={group()} />)
    fireEvent.click(screen.getByRole('button', { name: label(rg.table.editAria) }))
    fireEvent.change(screen.getByLabelText(rg.addDialog.accountNumber), { target: { value: '4010' } })
  }
  const submit = () => fireEvent.click(screen.getByRole('button', { name: rg.editDialog.save }))

  afterEach(() => {
    cleanup()
    update.mockReset()
    profiles.save.mockReset()
    Object.assign(profiles, { data: [], isError: false, isLoading: false, ids: ['le-1'], failedIds: [] })
    access.role = 'ADMIN'
  })

  it('saves the new account to the profile too, preselected', async () => {
    profiles.data = [profile]
    update.mockResolvedValue({})
    profiles.save.mockResolvedValue({})
    changeAccount()
    expect(screen.getByRole('checkbox', { name: applyLabel })).toBeChecked()
    submit()
    await waitFor(() =>
      expect(profiles.save).toHaveBeenCalledWith({
        legalEntityId: 'le-1',
        expectedVersion: 3,
        mappingRules: [{ ...profile.mapping_rules[0], revenueAccount: '4010' }],
      }),
    )
  })

  it('leaves the profile alone when unchecked', async () => {
    profiles.data = [profile]
    update.mockResolvedValue({})
    changeAccount()
    fireEvent.click(screen.getByRole('checkbox', { name: applyLabel }))
    submit()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(profiles.save).not.toHaveBeenCalled()
  })

  it('names the profile that was not saved, reloads and keeps the dialog open', async () => {
    profiles.data = [profile]
    update.mockResolvedValue({})
    profiles.save.mockRejectedValue(new Error('conflict'))
    changeAccount()
    submit()
    expect(await screen.findByRole('alert')).toHaveTextContent(rg.profileSync.saveFailed.replace('{{names}}', 'Nord'))
    expect(profiles.invalidate).toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('tells a role without the profile right that the profile stays unchanged (ACCOUNTING)', () => {
    access.role = 'ACCOUNTING'
    changeAccount()
    expect(screen.getByRole('status')).toHaveTextContent(rg.profileSync.blocked)
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  it('waits for the profiles and says why saving is disabled', () => {
    profiles.isLoading = true
    changeAccount()
    expect(screen.getByRole('button', { name: rg.editDialog.save })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(rg.profileSync.loading)
  })

  it.each([
    ['one of two profiles fails to load', ['le-1', 'le-2'], 'le-2', [profile]],
    ['a refetch fails over cached data', ['le-1'], 'le-1', [profile]],
  ])('saves no profile when %s, as the dialog says', async (_, ids, failed, data) => {
    Object.assign(profiles, { ids, failedIds: [failed], data })
    update.mockResolvedValue({})
    changeAccount()
    expect(screen.getByRole('alert')).toHaveTextContent(rg.profileSync.loadFailed)
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    submit()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(update).toHaveBeenCalledWith({ id: 2, name: 'Parts', account_number: '4010' })
    expect(profiles.save).not.toHaveBeenCalled()
  })

  it('says so when the profiles cannot be loaded', () => {
    profiles.isError = true
    changeAccount()
    expect(screen.getByRole('alert')).toHaveTextContent(rg.profileSync.loadFailed)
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
