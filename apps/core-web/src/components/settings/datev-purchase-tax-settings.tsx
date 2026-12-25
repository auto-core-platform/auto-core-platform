import * as React from 'react'
import { AlertTriangle, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import type { ProfileFieldErrors } from './accounting-profile-field-validation'
import { ProfileInput } from './accounting-profile-input'

export const DEFAULT_DATEV_PURCHASE_TAX_KEYS = {
  intraCommunity19: '19',
  intraCommunity7: '18',
  reverseCharge19: '94',
  reverseCharge7: '91',
} as const

export type DatevPurchaseTaxFormValues = {
  intraCommunity19: string
  intraCommunity7: string
  reverseCharge19: string
  reverseCharge7: string
  thirdCountryExpenseAccount: string
}

/**
 * Accounts with automatic input tax (AV) that could be picked as an expense
 * account; DATEV allows a tax key only on accounts without that function.
 * Source: DATEV SKR03 2020 (Art.-Nr. 11174) for 1xxx/3xxx, DATEV SKR04 2023
 * (Art.-Nr. 11175) for 1xxx/5xxx. Newer chart years and accounts the firm set
 * up itself are not covered.
 */
const DATEV_AUTOMATIC_PURCHASE_RANGES: ReadonlyArray<readonly [number, number]> = [
  // SKR04: advance payments
  [1181, 1182], [1184, 1184], [1186, 1186],
  // SKR03: advance payments, goods, outside services, discounts and bonuses
  [1511, 1511], [1518, 1518],
  [3010, 3019], [3030, 3039], [3060, 3060], [3062, 3063], [3066, 3067], [3070, 3071], [3075, 3076],
  [3089, 3089], [3091, 3092], [3106, 3106], [3108, 3108], [3110, 3110], [3113, 3113], [3115, 3115],
  [3120, 3121], [3123, 3123], [3125, 3126], [3130, 3130], [3133, 3133], [3135, 3135], [3140, 3141],
  [3143, 3143], [3145, 3146], [3150, 3151], [3153, 3154], [3300, 3309], [3400, 3409], [3420, 3430],
  [3435, 3435], [3440, 3440], [3505, 3509], [3540, 3550], [3553, 3553], [3560, 3560], [3565, 3565],
  [3710, 3711], [3714, 3715], [3717, 3718], [3720, 3721], [3724, 3725], [3730, 3731], [3733, 3734],
  [3736, 3736], [3738, 3738], [3741, 3741], [3743, 3746], [3748, 3748], [3750, 3751], [3754, 3755],
  [3760, 3761], [3780, 3781], [3784, 3785], [3788, 3788], [3790, 3794], [3796, 3796], [3798, 3798],
  // SKR04: goods, outside services, discounts and bonuses
  [5110, 5119], [5130, 5139], [5160, 5160], [5162, 5163], [5166, 5167], [5170, 5171], [5175, 5176],
  [5189, 5189], [5191, 5192], [5300, 5309], [5347, 5348], [5400, 5409], [5418, 5430], [5435, 5435],
  [5440, 5440], [5505, 5509], [5540, 5550], [5553, 5553], [5560, 5560], [5565, 5565], [5710, 5711],
  [5714, 5715], [5717, 5718], [5720, 5721], [5724, 5725], [5730, 5751], [5754, 5755], [5760, 5761],
  [5780, 5781], [5784, 5785], [5787, 5798], [5906, 5906], [5908, 5908], [5910, 5910], [5913, 5913],
  [5915, 5915], [5920, 5921], [5923, 5923], [5925, 5926], [5930, 5930], [5933, 5933], [5935, 5935],
  [5940, 5941], [5943, 5943], [5945, 5946], [5950, 5955],
]

/** Longer account numbers extend the 4-digit chart account by trailing digits. */
export function isDatevAutomaticPurchaseAccount(account: string): boolean {
  const trimmed = account.trim()
  if (!/^\d{4,9}$/.test(trimmed)) return false
  const base = Number(trimmed.slice(0, 4))
  return DATEV_AUTOMATIC_PURCHASE_RANGES.some(([from, to]) => base >= from && base <= to)
}

export function hasAnyDatevPurchaseTaxKey(values: DatevPurchaseTaxFormValues): boolean {
  return [
    values.intraCommunity19,
    values.intraCommunity7,
    values.reverseCharge19,
    values.reverseCharge7,
  ].some((value) => value.trim().length > 0)
}

function toDatevFieldValue(value: string | null | undefined, fallback: string): string {
  if (value === undefined) return fallback
  return value ?? ''
}

export function toDatevPurchaseTaxFormState(
  datev?: {
    purchaseTaxKeys?: {
      intraCommunity19?: string | null
      intraCommunity7?: string | null
      reverseCharge19?: string | null
      reverseCharge7?: string | null
    }
    thirdCountryExpenseAccount?: string | null
  },
): DatevPurchaseTaxFormValues {
  const keys = datev?.purchaseTaxKeys
  return {
    intraCommunity19: toDatevFieldValue(
      keys?.intraCommunity19,
      DEFAULT_DATEV_PURCHASE_TAX_KEYS.intraCommunity19,
    ),
    intraCommunity7: toDatevFieldValue(
      keys?.intraCommunity7,
      DEFAULT_DATEV_PURCHASE_TAX_KEYS.intraCommunity7,
    ),
    reverseCharge19: toDatevFieldValue(
      keys?.reverseCharge19,
      DEFAULT_DATEV_PURCHASE_TAX_KEYS.reverseCharge19,
    ),
    reverseCharge7: toDatevFieldValue(
      keys?.reverseCharge7,
      DEFAULT_DATEV_PURCHASE_TAX_KEYS.reverseCharge7,
    ),
    thirdCountryExpenseAccount: datev?.thirdCountryExpenseAccount ?? '',
  }
}

export function buildDatevSerializerParams(values: DatevPurchaseTaxFormValues) {
  const blankToNull = (value: string) => {
    const trimmed = value.trim()
    return trimmed === '' ? null : trimmed
  }
  return {
    purchaseTaxKeys: {
      intraCommunity19: blankToNull(values.intraCommunity19),
      intraCommunity7: blankToNull(values.intraCommunity7),
      reverseCharge19: blankToNull(values.reverseCharge19),
      reverseCharge7: blankToNull(values.reverseCharge7),
    },
    thirdCountryExpenseAccount: blankToNull(values.thirdCountryExpenseAccount),
  }
}

function hintStorageKey(legalEntityId: string): string {
  return `acp.datevPurchaseTaxHintDismissed.${legalEntityId}`
}

function readHintDismissed(legalEntityId: string): boolean {
  try {
    return window.localStorage.getItem(hintStorageKey(legalEntityId)) === '1'
  } catch {
    return false
  }
}

function persistHintDismissed(legalEntityId: string): void {
  try {
    window.localStorage.setItem(hintStorageKey(legalEntityId), '1')
  } catch {
    // Ignore storage errors in restricted environments.
  }
}

type DatevKeyTranslationKey =
  | 'legalEntities.profile.datev.keys.intraCommunity19'
  | 'legalEntities.profile.datev.keys.intraCommunity7'
  | 'legalEntities.profile.datev.keys.reverseCharge19'
  | 'legalEntities.profile.datev.keys.reverseCharge7'

type KeyFieldConfig = {
  id: string
  field: keyof typeof DEFAULT_DATEV_PURCHASE_TAX_KEYS
  labelKey: DatevKeyTranslationKey
  suggested: string
}

const KEY_FIELDS: readonly KeyFieldConfig[] = [
  {
    id: 'profile-datev-ig-19',
    field: 'intraCommunity19',
    labelKey: 'legalEntities.profile.datev.keys.intraCommunity19',
    suggested: DEFAULT_DATEV_PURCHASE_TAX_KEYS.intraCommunity19,
  },
  {
    id: 'profile-datev-ig-7',
    field: 'intraCommunity7',
    labelKey: 'legalEntities.profile.datev.keys.intraCommunity7',
    suggested: DEFAULT_DATEV_PURCHASE_TAX_KEYS.intraCommunity7,
  },
  {
    id: 'profile-datev-rc-19',
    field: 'reverseCharge19',
    labelKey: 'legalEntities.profile.datev.keys.reverseCharge19',
    suggested: DEFAULT_DATEV_PURCHASE_TAX_KEYS.reverseCharge19,
  },
  {
    id: 'profile-datev-rc-7',
    field: 'reverseCharge7',
    labelKey: 'legalEntities.profile.datev.keys.reverseCharge7',
    suggested: DEFAULT_DATEV_PURCHASE_TAX_KEYS.reverseCharge7,
  },
]

export function DatevPurchaseTaxSettings({
  legalEntityId,
  purchaseExpenseAccount,
  values,
  errors = {},
  onChange,
}: {
  legalEntityId: string
  purchaseExpenseAccount: string
  values: DatevPurchaseTaxFormValues
  errors?: ProfileFieldErrors
  onChange: (patch: Partial<DatevPurchaseTaxFormValues>) => void
}) {
  const { t } = useTranslation('settings')
  const [hintDismissed, setHintDismissed] = React.useState(() =>
    readHintDismissed(legalEntityId),
  )

  React.useEffect(() => {
    setHintDismissed(readHintDismissed(legalEntityId))
  }, [legalEntityId])

  const showAutomaticWarning =
    isDatevAutomaticPurchaseAccount(purchaseExpenseAccount) &&
    hasAnyDatevPurchaseTaxKey(values)
  const showThirdCountryWarning = isDatevAutomaticPurchaseAccount(
    values.thirdCountryExpenseAccount,
  )

  const handleDismissHint = () => {
    persistHintDismissed(legalEntityId)
    setHintDismissed(true)
  }

  return (
    <div className="space-y-4 rounded-md border border-border p-4">
      <div className="flex items-center gap-1.5">
        <p className="text-sm font-medium text-foreground">
          {t('legalEntities.profile.datev.purchaseTaxTitle')}
        </p>
        <InfoHint label={t('legalEntities.profile.datev.purchaseTaxInfoAria')}>
          {t('legalEntities.profile.datev.purchaseTaxInfo')}
        </InfoHint>
      </div>

      {!hintDismissed ? (
        <Alert data-testid="datev-test-import-hint">
          <AlertDescription className="flex items-center justify-between gap-2">
            <span>{t('legalEntities.profile.datev.testImportHint')}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-11 min-w-11 shrink-0"
              aria-label={t('legalEntities.profile.datev.dismissHint')}
              data-action-exempt="ui-state"
              onClick={handleDismissHint}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {showAutomaticWarning ? (
        <Alert
          variant="destructive"
          data-testid="datev-automatic-account-warning"
          role="alert"
        >
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription>
            {t('legalEntities.profile.datev.automaticAccountWarning', {
              account: purchaseExpenseAccount.trim(),
            })}
          </AlertDescription>
        </Alert>
      ) : null}

      {showThirdCountryWarning ? (
        <Alert variant="destructive" data-testid="datev-third-country-account-warning">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription>
            {t('legalEntities.profile.datev.automaticThirdCountryWarning', {
              account: values.thirdCountryExpenseAccount.trim(),
            })}
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-4">
        {KEY_FIELDS.map(({ id, field, labelKey, suggested }) => {
          const currentValue = values[field]
          const isSuggested = currentValue.trim() === suggested
          return (
            <div key={id} className="grid gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <Label htmlFor={id}>{t(labelKey)}</Label>
                {isSuggested ? (
                  <Badge variant="secondary">
                    {t('legalEntities.profile.datev.suggestedBadge')}
                  </Badge>
                ) : null}
              </div>
              <ProfileInput
                errors={errors}
                id={id}
                inputMode="numeric"
                pattern="[0-9]{1,4}"
                maxLength={4}
                placeholder={suggested}
                className="min-h-11"
                value={currentValue}
                onChange={(event) => onChange({ [field]: event.target.value })}
              />
            </div>
          )
        })}
      </div>

      <div className="grid max-w-sm gap-2">
        <div className="flex items-center gap-1.5">
          <Label htmlFor="profile-datev-third-country-account">
            {t('legalEntities.profile.datev.thirdCountryExpenseAccount.label')}
          </Label>
          <InfoHint
            label={t(
              'legalEntities.profile.datev.thirdCountryExpenseAccount.infoAria',
            )}
          >
            {t('legalEntities.profile.datev.thirdCountryExpenseAccount.info')}
          </InfoHint>
        </div>
        <ProfileInput
          errors={errors}
          id="profile-datev-third-country-account"
          inputMode="numeric"
          pattern="[0-9]{1,9}"
          maxLength={9}
          className="min-h-11"
          value={values.thirdCountryExpenseAccount}
          onChange={(event) =>
            onChange({ thirdCountryExpenseAccount: event.target.value })
          }
        />
      </div>
    </div>
  )
}
