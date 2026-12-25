import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import * as feesApi from '@/api/standard-fees'
import type { LegalEntityRecord } from '@/api/site-admin'
import { accessForRole } from '@/access/test-access'
import { changeUiLanguage, ensureNamespaceLoaded, initI18n } from '@/lib/i18n'
import settingsDe from '../../../../../locales/de/settings.json'
import { StandardFeesCard } from './StandardFeesCard'

const role = vi.hoisted(() => ({ current: 'ADMIN' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role.current as never) }))
vi.mock('@/api/standard-fees')
const sites = vi.hoisted(() => ({ current: { data: [] } as { data?: object[]; isError?: boolean } }))
vi.mock('@/api/site-admin', () => ({ useAdminSites: () => sites.current }))
vi.mock('@/api/useFinance', () => ({ useRevenueGroups: () => ({ data: [] }), useRevenueGroupTaxRates: () => ({ data: [19, 7] }) }))
vi.mock('@/api/labor', () => ({ useLaborCategories: () => ({}), useLaborOperations: () => ({}) }))
vi.mock('@/api/inventory', () => ({ useInventory: () => ({}) }))

const texts = settingsDe.legalEntities.standardFees
const entity = { id: 'le-1', country_iso: 'DE' } as LegalEntityRecord
const fee = {
  id: 'fee-1',
  legalEntityId: 'le-1',
  name: 'Altölentsorgung',
  netPrice: 0.8,
  taxRate: 19,
  revenueGroupId: null,
  chargeBasis: 'PER_UNIT' as const,
  triggers: [],
  siteSettings: [],
  isActive: false,
}
const save = vi.fn()
const list = (result: object) =>
  vi.mocked(feesApi.useStandardFees).mockReturnValue(result as ReturnType<typeof feesApi.useStandardFees>)

describe('StandardFeesCard (AUT-4070)', () => {
  beforeEach(async () => {
    await initI18n()
    await changeUiLanguage('de')
    await ensureNamespaceLoaded('settings')
    role.current = 'ADMIN'
    sites.current = { data: [] }
    save.mockReset().mockResolvedValue({})
    vi.mocked(feesApi.useSaveStandardFee).mockReturnValue({ mutateAsync: save, isPending: false } as never)
  })
  afterEach(cleanup)

  it('says so when there is no fee yet', () => {
    list({ data: [] })
    render(<StandardFeesCard entity={entity} />)

    expect(screen.getByText(texts.empty)).toBeTruthy()
    expect(screen.queryByRole('listitem')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows a load error', () => {
    list({ isError: true })
    render(<StandardFeesCard entity={entity} />)

    expect(screen.getByRole('alert').textContent).toBe(texts.loadFailed)
  })

  it('creates a fee from an example name and a price, and says why saving is not yet possible', async () => {
    list({ data: [] })
    render(<StandardFeesCard entity={entity} />)

    fireEvent.click(screen.getByRole('button', { name: texts.add }))
    expect(screen.getByText(texts.issues.name)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: texts.examples.battery }))
    expect(screen.getByText(texts.issues.price)).toBeTruthy()
    fireEvent.change(screen.getByLabelText(texts.netPrice), { target: { value: '3,50' } })
    fireEvent.click(screen.getByRole('button', { name: texts.save }))

    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({ name: texts.examples.battery, netPrice: 3.5, taxRate: 19, legalEntityId: 'le-1' }),
      ),
    )
  })

  it('marks a hidden fee and saves its edit', async () => {
    list({ data: [fee] })
    render(<StandardFeesCard entity={entity} />)

    expect(screen.getByText(texts.hidden)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: texts.editAria.replace('{{name}}', fee.name) }))
    fireEvent.click(screen.getByRole('checkbox', { name: texts.active }))
    fireEvent.click(screen.getByRole('button', { name: texts.save }))

    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ id: 'fee-1', isActive: true })))
  })

  it('keeps the setting of a site the form does not show', async () => {
    const hidden = { siteId: 'site-closed', netPrice: null, disabled: true }
    sites.current = { data: [{ id: 'site-1', name: 'Wien', legal_entity_id: 'le-1' }] }
    list({ data: [{ ...fee, siteSettings: [hidden] }] })
    render(<StandardFeesCard entity={entity} />)

    fireEvent.click(screen.getByRole('button', { name: texts.editAria.replace('{{name}}', fee.name) }))
    fireEvent.change(screen.getByLabelText(texts.netPrice), { target: { value: '0,90' } })
    fireEvent.click(screen.getByRole('button', { name: texts.save }))

    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ siteSettings: [hidden] })))
  })

  it.each([
    ['loading', {}, false],
    ['failed', { isError: true }, true],
  ])('opens no form while the sites are %s', (_state, result, showsError) => {
    sites.current = result
    list({ data: [fee] })
    render(<StandardFeesCard entity={entity} />)

    expect(screen.queryByRole('button', { name: texts.add })).toBeNull()
    expect(screen.queryByRole('button', { name: texts.editAria.replace('{{name}}', fee.name) })).toBeNull()
    expect(screen.queryByText(texts.sitesLoadFailed) !== null).toBe(showsError)
  })

  it('offers no changes without the permission', () => {
    role.current = 'ACCOUNTING'
    list({ data: [fee] })
    render(<StandardFeesCard entity={entity} />)

    expect(screen.getByText(fee.name)).toBeTruthy()
    expect(screen.queryByRole('button', { name: texts.add })).toBeNull()
    expect(screen.queryByRole('button', { name: texts.editAria.replace('{{name}}', fee.name) })).toBeNull()
  })
})
