import type { TyreStorageSettings, UpdateTyreStorageSettingsPayload } from '@/api/tyre-storage'

export type TyreSettingsDraft = {
  tyreQrScanEnabled: boolean
  tyrePrepareListEnabled: boolean
  prepareLeadWorkingDays: string
  summerSwapMonth: string
  summerSwapDay: string
  winterSwapMonth: string
  winterSwapDay: string
  dueForSwapDays: string
  /** Net fee per season in euros as typed; empty = no fee. */
  storageFee: string
  storageFeeDescription: string
}

export type TyreSettingsNumberField =
  | 'prepareLeadWorkingDays'
  | 'summerSwapMonth'
  | 'summerSwapDay'
  | 'winterSwapMonth'
  | 'winterSwapDay'
  | 'dueForSwapDays'

export const TYRE_SETTINGS_RANGES: Record<TyreSettingsNumberField, readonly [number, number]> = {
  prepareLeadWorkingDays: [1, 10],
  summerSwapMonth: [1, 12],
  summerSwapDay: [1, 31],
  winterSwapMonth: [1, 12],
  winterSwapDay: [1, 31],
  dueForSwapDays: [1, 180],
}

export function toTyreSettingsDraft(settings: TyreStorageSettings): TyreSettingsDraft {
  return {
    tyreQrScanEnabled: settings.tyreQrScanEnabled,
    tyrePrepareListEnabled: settings.tyrePrepareListEnabled,
    prepareLeadWorkingDays: String(settings.prepareLeadWorkingDays),
    summerSwapMonth: String(settings.summerSwapMonth),
    summerSwapDay: String(settings.summerSwapDay),
    winterSwapMonth: String(settings.winterSwapMonth),
    winterSwapDay: String(settings.winterSwapDay),
    dueForSwapDays: String(settings.dueForSwapDays),
    storageFee: settings.storageFeeCents == null ? '' : formatFeeInput(settings.storageFeeCents),
    storageFeeDescription: settings.storageFeeDescription ?? '',
  }
}

function formatFeeInput(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', ',')
}

const FEE_PATTERN = /^\d{1,4}(?:[.,]\d{1,2})?$/
const MAX_FEE_CENTS = 1_000_000

/** Euro text to cents: `null` for empty (no fee), `undefined` for an invalid text. */
export function parseStorageFeeCents(raw: string): number | null | undefined {
  const text = raw.trim()
  if (text === '') return null
  if (!FEE_PATTERN.test(text)) return undefined
  const cents = Math.round(Number(text.replace(',', '.')) * 100)
  return cents >= 1 && cents <= MAX_FEE_CENTS ? cents : undefined
}

export function isStorageFeeInvalid(draft: TyreSettingsDraft): boolean {
  return parseStorageFeeCents(draft.storageFee) === undefined
}

function parseInRange(raw: string, field: TyreSettingsNumberField): number | null {
  if (!/^\d+$/.test(raw.trim())) return null
  const value = Number(raw)
  const [min, max] = TYRE_SETTINGS_RANGES[field]
  return value >= min && value <= max ? value : null
}

/** Fields whose current text is not an integer inside the API range. */
export function getTyreSettingsErrors(draft: TyreSettingsDraft): TyreSettingsNumberField[] {
  return (Object.keys(TYRE_SETTINGS_RANGES) as TyreSettingsNumberField[]).filter(
    (field) => parseInRange(draft[field], field) === null,
  )
}

/** Null while any number is invalid. The receipt flag is left out so the stored value is kept. */
export function buildTyreSettingsPayload(draft: TyreSettingsDraft): UpdateTyreStorageSettingsPayload | null {
  if (getTyreSettingsErrors(draft).length > 0 || isStorageFeeInvalid(draft)) return null
  return {
    tyreQrScanEnabled: draft.tyreQrScanEnabled,
    tyrePrepareListEnabled: draft.tyrePrepareListEnabled,
    prepareLeadWorkingDays: Number(draft.prepareLeadWorkingDays),
    summerSwapMonth: Number(draft.summerSwapMonth),
    summerSwapDay: Number(draft.summerSwapDay),
    winterSwapMonth: Number(draft.winterSwapMonth),
    winterSwapDay: Number(draft.winterSwapDay),
    dueForSwapDays: Number(draft.dueForSwapDays),
    storageFeeCents: parseStorageFeeCents(draft.storageFee) ?? null,
    storageFeeDescription: draft.storageFeeDescription.trim() || null,
  }
}
