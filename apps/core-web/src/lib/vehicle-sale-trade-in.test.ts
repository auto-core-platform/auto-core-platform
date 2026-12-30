// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest'
import {
  EMPTY_TRADE_IN_DRAFT,
  buildTradeInInput,
  tradeInCredit,
  tradeInDraftFromPurchase,
  type TradeInDraft,
} from './vehicle-sale-trade-in'
import source from './vehicle-sale-trade-in.ts?raw'
import { changeUiLanguage, ensureNamespaceLoaded, i18n } from '@/lib/i18n'

const TODAY = new Date('2026-10-09T12:00:00Z')

const validDraft: TradeInDraft = {
  allowance: '15000',
  vin: 'trdnb000000000001',
  make: 'Skoda',
  model: 'Octavia',
  year: '2016',
  mileage: '98000',
  firstRegistrationDate: '2016-03-01',
  plate: '',
  agreedCondition: '',
  validUntil: '',
  color: ' ',
}

// The expected messages below are the English ones; the shared setup goes back to German after each test.
beforeEach(async () => {
  await changeUiLanguage('en')
  await ensureNamespaceLoaded('vehicleStock')
})

describe('buildTradeInInput', () => {
  it('reports an untouched form as empty so nothing is saved', () => {
    expect(buildTradeInInput(EMPTY_TRADE_IN_DRAFT, 20000, TODAY)).toEqual({ status: 'empty' })
  })

  it('builds the payload with a normalised VIN and omits blank optional fields', () => {
    const result = buildTradeInInput(validDraft, 20000, TODAY)

    expect(result).toEqual({
      status: 'valid',
      input: {
        allowance: 15000,
        vin: 'TRDNB000000000001',
        make: 'Skoda',
        model: 'Octavia',
        year: 2016,
        mileage: 98000,
        first_registration_date: '2016-03-01',
        plate: undefined,
        color: undefined,
      },
    })
  })

  it('accepts an allowance with cents without float rounding errors', () => {
    const result = buildTradeInInput({ ...validDraft, allowance: '15000.10' }, 20000, TODAY)
    expect(result.status).toBe('valid')
    if (result.status === 'valid') expect(result.input.allowance).toBe(15000.1)
  })

  it.each([
    ['zero', '0', 'Enter a trade-in allowance greater than zero.'],
    ['negative', '-250', 'Enter a trade-in allowance greater than zero.'],
    ['more than two decimals', '15000.005', 'The allowance can have at most two decimal places.'],
    ['above the sale price', '20000.01', 'The allowance cannot exceed the sale price.'],
  ])('rejects an allowance that is %s', (_label, allowance, message) => {
    expect(buildTradeInInput({ ...validDraft, allowance }, 20000, TODAY)).toEqual({
      status: 'invalid',
      field: 'allowance',
      message,
    })
  })

  it('accepts an allowance equal to the sale price', () => {
    expect(buildTradeInInput({ ...validDraft, allowance: '20000' }, 20000, TODAY).status).toBe('valid')
  })

  it.each([
    ['too short', 'TRDNB00000000001'],
    ['contains I', 'TRDNB00000000000I'],
    ['contains O', 'TRDNB0000000000O1'],
    ['contains Q', 'TRDNB0000000000Q1'],
  ])('rejects a VIN that is %s', (_label, vin) => {
    expect(buildTradeInInput({ ...validDraft, vin }, 20000, TODAY)).toEqual({
      status: 'invalid',
      field: 'vin',
      message: 'The VIN must have 17 characters and no I, O or Q.',
    })
  })

  it('requires the model', () => {
    expect(buildTradeInInput({ ...validDraft, model: '  ' }, 20000, TODAY)).toEqual({
      status: 'invalid',
      field: 'model',
      message: 'Enter the make and model of the trade-in vehicle.',
    })
  })

  it('requires the make', () => {
    expect(buildTradeInInput({ ...validDraft, make: '' }, 20000, TODAY)).toEqual({
      status: 'invalid',
      field: 'make',
      message: 'Enter the make and model of the trade-in vehicle.',
    })
  })

  it('rejects an implausible model year', () => {
    expect(buildTradeInInput({ ...validDraft, year: '1850' }, 20000, TODAY)).toEqual({
      status: 'invalid',
      field: 'year',
      message: 'Enter a valid model year.',
    })
  })

  it('rejects negative or fractional mileage', () => {
    const message = 'Mileage must be a whole number of zero or more.'
    expect(buildTradeInInput({ ...validDraft, mileage: '-1' }, 20000, TODAY)).toEqual({
      status: 'invalid',
      field: 'mileage',
      message,
    })
    expect(buildTradeInInput({ ...validDraft, mileage: '10.5' }, 20000, TODAY)).toEqual({
      status: 'invalid',
      field: 'mileage',
      message,
    })
  })

  it('rejects a first registration date in the future', () => {
    expect(buildTradeInInput({ ...validDraft, firstRegistrationDate: '2027-01-01' }, 20000, TODAY)).toEqual({
      status: 'invalid',
      field: 'firstRegistrationDate',
      message: 'First registration cannot be in the future.',
    })
  })
})

describe('the contract facts of a trade-in', () => {
  it('sends the agreed condition and the last day the valuation counts, and leaves empty ones out', () => {
    const filled = buildTradeInInput({ ...validDraft, agreedCondition: ' gepflegt ', validUntil: '2030-05-31' }, 20000, TODAY)
    expect(filled).toMatchObject({ input: { agreed_condition: 'gepflegt', valid_until: '2030-05-31' } })
    const empty = buildTradeInInput(validDraft, 20000, TODAY)
    expect(empty).toMatchObject({ input: { agreed_condition: undefined, valid_until: undefined } })
  })
})

describe('tradeInDraftFromPurchase', () => {
  it('hydrates the form from a saved trade-in purchase', () => {
    expect(
      tradeInDraftFromPurchase({
        id: 'purchase-1',
        purchase_number: 'VP-2026-0002',
        status: 'DRAFT',
        vin: 'TRDNB000000000001',
        make: 'Skoda',
        model: 'Octavia',
        year: 2016,
        mileage: 98000,
        first_registration_date: '2016-03-01T00:00:00.000Z',
        plate: null,
        color: 'Silver',
        agreed_condition: 'keine Schäden',
        valid_until: '2016-05-31T00:00:00.000Z',
        purchase_price: '15000.00',
      }),
    ).toEqual({
      allowance: '15000.00',
      vin: 'TRDNB000000000001',
      make: 'Skoda',
      model: 'Octavia',
      year: '2016',
      mileage: '98000',
      firstRegistrationDate: '2016-03-01',
      plate: '',
      color: 'Silver',
      agreedCondition: 'keine Schäden',
      validUntil: '2016-05-31',
    })
  })

  it('returns an empty draft when there is no trade-in', () => {
    expect(tradeInDraftFromPurchase(null)).toEqual(EMPTY_TRADE_IN_DRAFT)
  })
})

describe('tradeInCredit (AUT-4601)', () => {
  it.each([
    [15000, '9000.00', 6000],
    [9000, '11000.00', 0],
    [15000, undefined, 15000],
    [15000, null, null],
  ])('takes %s with a loan of %s off the price as %s', (allowance, bank, credit) => {
    expect(tradeInCredit(allowance, bank)).toBe(credit)
  })
})

describe('the messages of the trade-in form (AUT-3584)', () => {
  const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')

  it('holds no sentence in the code: every message comes from the translation files', () => {
    const literals = [...code.matchAll(/(['"`])((?:(?!\1)[^\\\n])*)\1/g)].map((match) => match[2])
    expect(literals.filter((literal) => /\s/.test(literal ?? ''))).toEqual([])
    // Every refusal goes through `invalid(field, …)`, and its text is a translation call.
    const refusals = [...code.matchAll(/return invalid\([^,]+, (.*)/g)].map((match) => match[1] ?? '')
    expect(refusals.length).toBe(9)
    expect(refusals.filter((text) => !text.startsWith('i18n.t('))).toEqual([])
  })

  it.each(['de', 'en'])('has every referenced key in %s', (lng) => {
    const keys = [...code.matchAll(/i18n\.t\('([^']+)'/g)].map((match) => match[1] ?? '')
    expect(keys.length).toBeGreaterThanOrEqual(9)
    expect(keys.filter((key) => !i18n.exists(key, { ns: 'vehicleStock', lng, fallbackLng: [] }))).toEqual([])
  })

  it('answers in German when the app is German', async () => {
    await changeUiLanguage('de')
    expect(buildTradeInInput({ ...validDraft, vin: 'ABC' }, 20000, TODAY)).toMatchObject({
      message: 'Die FIN braucht 17 Zeichen, ohne I, O oder Q.',
    })
  })
})
