import { describe, expect, it } from 'vitest'
import type { StandardFee } from '@/api/standard-fees'
import { standardFeeFormIssue, toStandardFeeForm, toStandardFeePayload } from './standard-fee-form'

const fee: StandardFee = {
  id: 'fee-1',
  legalEntityId: 'le-1',
  name: 'Altölentsorgung',
  netPrice: 0.8,
  taxRate: 19,
  revenueGroupId: null,
  chargeBasis: 'PER_UNIT',
  triggers: [{ kind: 'PART_REVENUE_GROUP', refId: '3', label: 'Öl' }],
  siteSettings: [{ siteId: 'site-1', netPrice: 1.2, disabled: false }],
  isActive: true,
}

describe('standard fee form (AUT-4070)', () => {
  it('round-trips a fee with a German price and a site price', () => {
    const form = toStandardFeeForm(fee, ['site-1', 'site-2'], 19, 'de')

    expect(form.netPrice).toBe('0,80')
    expect(toStandardFeePayload(form, 'le-1', 'de', 'fee-1')).toMatchObject({
      id: 'fee-1',
      netPrice: 0.8,
      chargeBasis: 'PER_UNIT',
      triggers: [{ kind: 'PART_REVENUE_GROUP', refId: '3' }],
      siteSettings: [{ siteId: 'site-1', netPrice: 1.2, disabled: false }],
    })
  })

  it('sends a switched-off site without a price', () => {
    const form = toStandardFeeForm(fee, ['site-2'], 19, 'de')
    form.sites = [{ siteId: 'site-2', price: '', disabled: true }]

    expect(toStandardFeePayload(form, 'le-1', 'de').siteSettings).toEqual([
      { siteId: 'site-2', netPrice: null, disabled: true },
      // Site 1 is not shown: its stored price stays.
      { siteId: 'site-1', netPrice: 1.2, disabled: false },
    ])
  })

  it.each([
    ['name', { name: '  ' }],
    ['price', { netPrice: '' }],
    ['price', { netPrice: '-1' }],
    ['sitePrice', { sites: [{ siteId: 'site-1', price: 'abc', disabled: false }] }],
  ] as const)('names the %s problem', (issue, change) => {
    const form = { ...toStandardFeeForm(fee, ['site-1'], 19, 'de'), ...change }

    expect(standardFeeFormIssue({ ...form, sites: [...form.sites] }, 'de')).toBe(issue)
  })

  it('starts empty for a new fee, with nothing to save', () => {
    const form = toStandardFeeForm(null, [], 19, 'de')

    expect(form).toMatchObject({ name: '', netPrice: '', taxRate: '19', chargeBasis: 'PER_ORDER' })
    expect(standardFeeFormIssue(form, 'de')).toBe('name')
  })
})
