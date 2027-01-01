import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import '@/lib/i18n'

import { BadDebtAccountFields } from './bad-debt-account-fields'
import deSettings from '../../../../../../locales/de/settings.json'

const de = deSettings.legalEntities.profile.badDebt
const values = { badDebtLossAccount: '', badDebtTaxAccount: '' }

afterEach(cleanup)

describe('AUT-4237: bad debt accounts in the export profile', () => {
  it('starts without a default and reports what is typed for each account', () => {
    const onChange = vi.fn()
    render(<BadDebtAccountFields profileCode="ACP-RZL-AT-EUR-1" values={values} onChange={onChange} />)

    expect(screen.getByLabelText(de.lossLabel)).toHaveValue('')
    fireEvent.change(screen.getByLabelText(de.lossLabel), { target: { value: '7800' } })
    fireEvent.change(screen.getByLabelText(de.taxLabel), { target: { value: '3520' } })

    expect(onChange.mock.calls).toEqual([[{ badDebtLossAccount: '7800' }], [{ badDebtTaxAccount: '3520' }]])
  })

  it('shows nothing before an accounting system is chosen', () => {
    const { container } = render(<BadDebtAccountFields profileCode="" values={values} onChange={vi.fn()} />)

    expect(container).toBeEmptyDOMElement()
  })
})
