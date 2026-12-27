import type { VehicleSaleTradeInInput, VehicleSaleTradeInPurchase } from '@/api/vehicle-stock'
import { i18n } from '@/lib/i18n'

/** ISO 3779 VIN: 17 characters, no I, O or Q. Matches the backend DTO. */
export const TRADE_IN_VIN_PATTERN = /^[A-HJ-NPR-Z0-9]{17}$/

export type TradeInDraft = {
  allowance: string
  /** AUT-4240: AT only. Absent until edited: the field then shows the allowance. */
  actualValue?: string
  vin: string
  make: string
  model: string
  year: string
  mileage: string
  firstRegistrationDate: string
  plate: string
  color: string
  agreedCondition: string
  validUntil: string
}

export const EMPTY_TRADE_IN_DRAFT: TradeInDraft = {
  allowance: '',
  vin: '',
  make: '',
  model: '',
  year: '',
  mileage: '',
  firstRegistrationDate: '',
  plate: '',
  color: '',
  agreedCondition: '',
  validUntil: '',
}

export function tradeInDraftFromPurchase(purchase: VehicleSaleTradeInPurchase | null | undefined): TradeInDraft {
  if (!purchase) return EMPTY_TRADE_IN_DRAFT
  return {
    allowance: String(purchase.purchase_price),
    ...(purchase.trade_in_actual_value != null ? { actualValue: String(purchase.trade_in_actual_value) } : {}),
    vin: purchase.vin ?? '',
    make: purchase.make,
    model: purchase.model,
    year: String(purchase.year),
    mileage: purchase.mileage == null ? '' : String(purchase.mileage),
    firstRegistrationDate: purchase.first_registration_date?.slice(0, 10) ?? '',
    plate: purchase.plate ?? '',
    color: purchase.color ?? '',
    agreedCondition: purchase.agreed_condition ?? '',
    validUntil: purchase.valid_until?.slice(0, 10) ?? '',
  }
}

/** The draft field an invalid result is about, so the form can mark that input invalid. */
export type TradeInField = Exclude<keyof TradeInDraft, 'plate' | 'color' | 'agreedCondition' | 'validUntil'>

export type TradeInDraftResult =
  | { status: 'empty' }
  | { status: 'invalid'; field: TradeInField; message: string }
  | { status: 'valid'; input: VehicleSaleTradeInInput }

/** What the contract says about the car's state and how long the valuation counts; both optional. */
function contractFacts(draft: TradeInDraft) {
  return {
    agreed_condition: draft.agreedCondition.trim() || undefined,
    valid_until: draft.validUntil.trim() || undefined,
  }
}

/**
 * Validates the trade-in form the same way the backend does, so the autosave only sends
 * payloads the server accepts. The backend stays the authority on every rule.
 */
export function buildTradeInInput(
  draft: TradeInDraft,
  salePrice: number,
  today: Date = new Date(),
  /** The field is shown; a hidden value never blocks the save. */
  actualValueApplies = false,
): TradeInDraftResult {
  const hasAnyValue = Object.values(draft).some((value) => value.trim() !== '')
  if (!hasAnyValue) return { status: 'empty' }

  const allowanceText = draft.allowance.trim()
  const allowance = Number(allowanceText)
  if (!allowanceText || !Number.isFinite(allowance) || allowance <= 0) {
    return { status: 'invalid', field: 'allowance', message: i18n.t('sale.tradeIn.validation.allowanceRequired', { ns: 'vehicleStock' }) }
  }
  if (!/^\d+(\.\d{1,2})?$/.test(allowanceText)) {
    return { status: 'invalid', field: 'allowance', message: i18n.t('sale.tradeIn.validation.allowanceDecimals', { ns: 'vehicleStock' }) }
  }
  if (Number.isFinite(salePrice) && salePrice > 0 && allowance > salePrice) {
    return { status: 'invalid', field: 'allowance', message: i18n.t('sale.tradeIn.validation.allowanceAbovePrice', { ns: 'vehicleStock' }) }
  }

  if (actualValueApplies && !isActualValueValid(draft.actualValue, allowance)) {
    return {
      status: 'invalid',
      field: 'actualValue',
      message: i18n.t('sale.tradeIn.actualValueInvalid', { ns: 'vehicleStock' }),
    }
  }

  const vin = draft.vin.trim().toUpperCase()
  if (!TRADE_IN_VIN_PATTERN.test(vin)) {
    return { status: 'invalid', field: 'vin', message: i18n.t('sale.tradeIn.validation.vinInvalid', { ns: 'vehicleStock' }) }
  }

  const make = draft.make.trim()
  const model = draft.model.trim()
  if (!make || !model) {
    return {
      status: 'invalid',
      field: make ? 'model' : 'make',
      message: i18n.t('sale.tradeIn.validation.makeModelRequired', { ns: 'vehicleStock' }),
    }
  }

  const year = Number(draft.year)
  if (!Number.isInteger(year) || year < 1900 || year > 2100) {
    return { status: 'invalid', field: 'year', message: i18n.t('sale.tradeIn.validation.yearInvalid', { ns: 'vehicleStock' }) }
  }

  const mileageText = draft.mileage.trim()
  const mileage = mileageText === '' ? undefined : Number(mileageText)
  if (mileage !== undefined && (!Number.isInteger(mileage) || mileage < 0)) {
    return { status: 'invalid', field: 'mileage', message: i18n.t('sale.tradeIn.validation.mileageInvalid', { ns: 'vehicleStock' }) }
  }

  const firstRegistration = draft.firstRegistrationDate.trim()
  if (firstRegistration && new Date(firstRegistration).getTime() > today.getTime()) {
    return { status: 'invalid', field: 'firstRegistrationDate', message: i18n.t('sale.tradeIn.validation.firstRegistrationFuture', { ns: 'vehicleStock' }) }
  }

  return {
    status: 'valid',
    input: {
      allowance,
      ...actualValueInput(draft, allowance),
      vin,
      make,
      model,
      year,
      mileage,
      first_registration_date: firstRegistration || undefined,
      plate: draft.plate.trim() || undefined,
      color: draft.color.trim() || undefined,
      ...contractFacts(draft),
    },
  }
}

/** AUT-4240: the actual value to send; only one below the allowance says anything. */
function actualValueInput(draft: TradeInDraft, allowance: number) {
  const value = Number(draft.actualValue?.trim() || allowance)
  return value < allowance ? { actual_value: value } : {}
}

/** AUT-4240: whether the edited actual value can be saved; an untouched field is the allowance. */
function isActualValueValid(text: string | undefined, allowance: number): boolean {
  if (text === undefined) return true
  const value = Number(text)
  return /^\d+(\.\d{1,2})?$/.test(text.trim()) && value > 0 && value <= allowance
}

/** AUT-4601: with a loan only the buyer's part of the trade-in value comes off the price. */
export function tradeInCredit(allowance: number, bankAmount: string | null | undefined): number {
  return bankAmount ? Math.max(allowance - Number(bankAmount), 0) : allowance
}
