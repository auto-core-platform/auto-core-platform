import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import deSettings from '../../../../../../locales/de/settings.json'
import { DATEV_PROFILE_CODE } from './accounting-profile-state'
import { VehiclePurchaseAccountFields } from './accounting-profile-fields'

const texts = deSettings.legalEntities.profile.vehicleAccounts

afterEach(() => {
  cleanup()
})

describe('VehiclePurchaseAccountFields (AUT-4528)', () => {
  it('shows the contra and cost of sale accounts and reports each change', () => {
    const onChange = vi.fn()
    render(
      <VehiclePurchaseAccountFields
        profileCode={DATEV_PROFILE_CODE}
        stockAccount="3200"
        sellerAccount=""
        costAccounts={{ vehicleWorkAccount: '4980', vehicleExternalCostAccount: '', vehicleCostOfSaleAccount: '' }}
        errors={{}}
        onChange={onChange}
      />,
    )

    expect(screen.getByLabelText(texts.workLabel)).toHaveValue('4980')
    fireEvent.change(screen.getByLabelText(texts.externalLabel), { target: { value: '4960' } })
    fireEvent.change(screen.getByLabelText(texts.costOfSaleLabel), { target: { value: '5200' } })

    expect(onChange).toHaveBeenNthCalledWith(1, { vehicleExternalCostAccount: '4960' })
    expect(onChange).toHaveBeenNthCalledWith(2, { vehicleCostOfSaleAccount: '5200' })
  })
})
