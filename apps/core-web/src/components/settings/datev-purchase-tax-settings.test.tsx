import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import deSettings from '../../../../../locales/de/settings.json'
import {
  DatevPurchaseTaxSettings,
  DEFAULT_DATEV_PURCHASE_TAX_KEYS,
  isDatevAutomaticPurchaseAccount,
} from './datev-purchase-tax-settings'

registerGermanUiForTests()

const DEFAULT_VALUES = {
  ...DEFAULT_DATEV_PURCHASE_TAX_KEYS,
  thirdCountryExpenseAccount: '',
}

describe('DatevPurchaseTaxSettings (AUT-2885)', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('shows pre-filled keys 19/18/94/91 with Vorschlag badges and hides the badge when edited', () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <DatevPurchaseTaxSettings
        legalEntityId="le-de-1"
        purchaseExpenseAccount="3200"
        values={DEFAULT_VALUES}
        onChange={onChange}
      />,
    )

    expect(screen.getByLabelText(deSettings.legalEntities.profile.datev.keys.intraCommunity19)).toHaveValue('19')
    expect(screen.getByLabelText(deSettings.legalEntities.profile.datev.keys.intraCommunity7)).toHaveValue('18')
    expect(screen.getByLabelText(deSettings.legalEntities.profile.datev.keys.reverseCharge19)).toHaveValue('94')
    expect(screen.getByLabelText(deSettings.legalEntities.profile.datev.keys.reverseCharge7)).toHaveValue('91')
    expect(screen.getAllByText(deSettings.legalEntities.profile.datev.suggestedBadge)).toHaveLength(4)

    fireEvent.change(
      screen.getByLabelText(deSettings.legalEntities.profile.datev.keys.intraCommunity19),
      { target: { value: '29' } },
    )
    expect(onChange).toHaveBeenCalledWith({ intraCommunity19: '29' })

    rerender(
      <DatevPurchaseTaxSettings
        legalEntityId="le-de-1"
        purchaseExpenseAccount="3200"
        values={{ ...DEFAULT_VALUES, intraCommunity19: '29' }}
        onChange={onChange}
      />,
    )
    expect(screen.getAllByText(deSettings.legalEntities.profile.datev.suggestedBadge)).toHaveLength(3)
  })

  it('shows the one-time test-import hint once and remembers dismissal without blocking inputs', () => {
    const { unmount } = render(
      <DatevPurchaseTaxSettings
        legalEntityId="le-de-1"
        purchaseExpenseAccount="3200"
        values={DEFAULT_VALUES}
        onChange={vi.fn()}
      />,
    )

    expect(screen.getByTestId('datev-test-import-hint')).toHaveTextContent(
      deSettings.legalEntities.profile.datev.testImportHint,
    )
    expect(screen.getByLabelText(deSettings.legalEntities.profile.datev.keys.intraCommunity19)).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: deSettings.legalEntities.profile.datev.dismissHint }))
    expect(screen.queryByTestId('datev-test-import-hint')).toBeNull()

    unmount()
    render(
      <DatevPurchaseTaxSettings
        legalEntityId="le-de-1"
        purchaseExpenseAccount="3200"
        values={DEFAULT_VALUES}
        onChange={vi.fn()}
      />,
    )
    expect(screen.queryByTestId('datev-test-import-hint')).toBeNull()
  })

  it('warns when an automatic tax account is combined with any purchase tax key', () => {
    expect(isDatevAutomaticPurchaseAccount('3425')).toBe(true)
    expect(isDatevAutomaticPurchaseAccount('3123')).toBe(true)
    expect(isDatevAutomaticPurchaseAccount('5425')).toBe(true)
    expect(isDatevAutomaticPurchaseAccount('5923')).toBe(true)
    // Ranges and longer account numbers (DATEV SKR03 2020 / SKR04 2023).
    for (const account of ['3300', '3400', '3409', '3550', '34000', '54001', '5300', '5409']) {
      expect(isDatevAutomaticPurchaseAccount(account), account).toBe(true)
    }
    // 3122 is reserved; 3200/5200 and 3551/5551 carry no automatic function.
    for (const account of ['3122', '3200', '5200', '3551', '5551', '340', '']) {
      expect(isDatevAutomaticPurchaseAccount(account), account).toBe(false)
    }

    const { rerender } = render(
      <DatevPurchaseTaxSettings
        legalEntityId="le-de-1"
        purchaseExpenseAccount="3425"
        values={DEFAULT_VALUES}
        onChange={vi.fn()}
      />,
    )
    expect(screen.getByTestId('datev-automatic-account-warning')).toHaveTextContent('3425')

    rerender(
      <DatevPurchaseTaxSettings
        legalEntityId="le-de-1"
        purchaseExpenseAccount="3200"
        values={DEFAULT_VALUES}
        onChange={vi.fn()}
      />,
    )
    expect(screen.queryByTestId('datev-automatic-account-warning')).toBeNull()
  })

  it('warns when the third-country account is an automatic account', () => {
    const { rerender } = render(
      <DatevPurchaseTaxSettings
        legalEntityId="le-de-1"
        purchaseExpenseAccount="3200"
        values={{ ...DEFAULT_VALUES, thirdCountryExpenseAccount: '3550' }}
        onChange={vi.fn()}
      />,
    )
    expect(screen.getByTestId('datev-third-country-account-warning')).toHaveTextContent('3550')

    rerender(
      <DatevPurchaseTaxSettings
        legalEntityId="le-de-1"
        purchaseExpenseAccount="3200"
        values={{ ...DEFAULT_VALUES, thirdCountryExpenseAccount: '3551' }}
        onChange={vi.fn()}
      />,
    )
    expect(screen.queryByTestId('datev-third-country-account-warning')).toBeNull()
  })
})
