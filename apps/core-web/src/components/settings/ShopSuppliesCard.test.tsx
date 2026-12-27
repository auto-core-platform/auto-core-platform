import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import * as financeApi from '@/api/useFinance'
import * as siteApi from '@/api/site-admin'
import deSettings from '../../../../../locales/de/settings.json'
import enSettings from '../../../../../locales/en/settings.json'
import { changeUiLanguage, initI18n } from '@/lib/i18n'

import { ShopSuppliesCard } from './ShopSuppliesCard'

vi.mock('@/api/site-admin')
vi.mock('@/api/useFinance')

const texts = deSettings.legalEntities.shopSupplies
const mutateAsync = vi.fn().mockResolvedValue({})

const entity = (revenueGroup: string | null) =>
  ({
    id: 'le-1',
    shop_supplies_enabled: true,
    shop_supplies_percent: '3.00',
    shop_supplies_base: 'BOTH',
    shop_supplies_cap_net: null,
    shop_supplies_revenue_group: revenueGroup,
  }) as siteApi.LegalEntityRecord

const groups = (patch: object = {}) =>
  vi.mocked(financeApi.useRevenueGroups).mockReturnValue({
    data: [
      { id: 1, name: 'Kleinmaterial', is_active: true },
      { id: 2, name: 'Altgruppe', is_active: false },
    ],
    isError: false,
    ...patch,
  } as never)

const open = (revenueGroup: string | null) => render(<ShopSuppliesCard entity={entity(revenueGroup)} onSaved={vi.fn()} />)
const picker = () => screen.getByRole('combobox', { name: texts.revenueGroup })
const save = () => fireEvent.click(screen.getByRole('button', { name: texts.save }))
const changePercent = () => fireEvent.change(screen.getByLabelText(texts.percent), { target: { value: '4' } })
const unknownWarning = (name: string) => texts.revenueGroupUnknown.replace('{{name}}', name)

describe('ShopSuppliesCard revenue group (AUT-3400)', () => {
  beforeEach(async () => {
    await initI18n()
    await changeUiLanguage('de')
    mutateAsync.mockClear()
    vi.mocked(siteApi.useUpdateLegalEntity).mockReturnValue({ mutateAsync, isPending: false } as never)
    groups()
  })
  afterEach(cleanup)

  it('offers no group with its explanation and only the active groups, then saves the chosen one', () => {
    open(null)
    expect(picker()).toHaveTextContent(texts.revenueGroupNone)
    expect(screen.getByText(texts.revenueGroupNoneHint)).toBeInTheDocument()

    fireEvent.click(picker())
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      texts.revenueGroupNone,
      'Kleinmaterial',
    ])
    fireEvent.click(screen.getByRole('option', { name: 'Kleinmaterial' }))
    save()

    expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ shopSuppliesRevenueGroup: 'Kleinmaterial' }))
  })

  it('loads the groups only while its section is shown', () => {
    const view = render(<ShopSuppliesCard entity={entity(null)} onSaved={vi.fn()} active={false} />)
    expect(financeApi.useRevenueGroups).toHaveBeenLastCalledWith({ enabled: false })

    view.rerender(<ShopSuppliesCard entity={entity(null)} onSaved={vi.fn()} active />)
    expect(financeApi.useRevenueGroups).toHaveBeenLastCalledWith({ enabled: true })
  })

  it.each(['Kleinmatrial', 'Altgruppe'])('warns about the stored invalid group %s', (stored) => {
    open(stored)
    expect(screen.getByRole('alert')).toHaveTextContent(unknownWarning(stored))
    expect(picker()).toHaveTextContent(texts.revenueGroupInvalidOption.replace('{{name}}', stored))
  })

  it('saves other settings without resending an invalid stored group', () => {
    open('Kleinmatrial')
    changePercent()
    save()

    expect(mutateAsync).toHaveBeenCalledTimes(1)
    expect(mutateAsync.mock.calls[0][0]).not.toHaveProperty('shopSuppliesRevenueGroup')
  })

  it('clears an invalid stored group when no group is chosen', () => {
    open('Kleinmatrial')
    fireEvent.click(picker())
    fireEvent.click(screen.getByRole('option', { name: texts.revenueGroupNone }))
    save()

    expect(screen.queryByRole('alert')).toBeNull()
    expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ shopSuppliesRevenueGroup: null }))
  })

  it('says that the groups could not be loaded and does not call the stored group invalid', () => {
    groups({ data: undefined, isError: true })
    open('Kleinmaterial')

    expect(screen.getByRole('alert')).toHaveTextContent(texts.revenueGroupLoadFailed)
    expect(picker()).toHaveTextContent('Kleinmaterial')
    expect(screen.queryByText(unknownWarning('Kleinmaterial'))).toBeNull()
  })

  it('shows the choice and the warning in English', async () => {
    await changeUiLanguage('en')
    open('Kleinmatrial')

    const english = enSettings.legalEntities.shopSupplies
    expect(screen.getByRole('alert')).toHaveTextContent(english.revenueGroupUnknown.replace('{{name}}', 'Kleinmatrial'))
  })
})
