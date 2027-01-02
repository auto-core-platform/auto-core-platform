import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import '@/lib/i18n'

import { buildProfileUpdatePayload, toProfileFormState } from './accounting-profile-state'
import { BadDebtAccountFields } from './bad-debt-account-fields'
import deSettings from '../../../../../../locales/de/settings.json'

const de = deSettings.legalEntities.profile.badDebt
const taxAccounts = { vat20: '', vat19: '', vat13: '', vat10: '', vat7: '', margin: '' }
const values = { badDebtLossAccount: '', badDebtTaxAccounts: taxAccounts }

afterEach(cleanup)

describe('AUT-4237: bad debt accounts in the export profile', () => {
  it('starts without a default and reports what is typed for each account', () => {
    const onChange = vi.fn()
    render(<BadDebtAccountFields profileCode="ACP-RZL-AT-EUR-1" values={values} errors={{}} onChange={onChange} />)

    expect(screen.getByLabelText(de.lossLabel)).toHaveValue('')
    fireEvent.change(screen.getByLabelText(de.lossLabel), { target: { value: '7800' } })
    fireEvent.change(screen.getByLabelText(de.taxLabels.vat13), { target: { value: '3520' } })

    expect(onChange.mock.calls).toEqual([
      [{ badDebtLossAccount: '7800' }],
      [{ badDebtTaxAccounts: { ...taxAccounts, vat13: '3520' } }],
    ])
  })

  it.each([
    ['ACP-RZL-AT-EUR-1', ['vat20', 'vat13', 'vat10'], ['vat19', 'vat7', 'margin']],
    ['ACP-DATEV-DE-EUR-1', ['vat19', 'vat7', 'margin'], ['vat20', 'vat13', 'vat10']],
  ] as const)('asks %s for the accounts of its country', (profileCode, shown, hidden) => {
    render(<BadDebtAccountFields profileCode={profileCode} values={values} errors={{}} onChange={vi.fn()} />)

    for (const key of shown) expect(screen.getByLabelText(de.taxLabels[key])).toBeInTheDocument()
    for (const key of hidden) expect(screen.queryByLabelText(de.taxLabels[key])).not.toBeInTheDocument()
  })

  it('loads the stored accounts and sends every rate back, an empty one as null', () => {
    const form = toProfileFormState({
      profile_code: 'ACP-DATEV-DE-EUR-1',
      serializer_params: { badDebtTaxAccounts: { vat19: '1776' } },
      mapping_rules: [],
    } as unknown as Parameters<typeof toProfileFormState>[0])

    expect(form.badDebtTaxAccounts).toEqual({ ...taxAccounts, vat19: '1776' })
    expect(buildProfileUpdatePayload('le-1', 1, form).serializerParams?.badDebtTaxAccounts).toEqual({
      vat20: null,
      vat19: '1776',
      vat13: null,
      vat10: null,
      vat7: null,
      margin: null,
    })
  })

  it('shows nothing before an accounting system is chosen', () => {
    const { container } = render(<BadDebtAccountFields profileCode="" values={values} errors={{}} onChange={vi.fn()} />)

    expect(container).toBeEmptyDOMElement()
  })
})
