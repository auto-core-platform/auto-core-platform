import * as React from 'react'
import { AlertTriangle, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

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
 * Common DATEV SKR03/SKR04 automatic tax accounts for intra-community acquisitions
 * and § 13b reverse charge. Setting a BU key on an automatic account causes double
 * or invalid tax postings in DATEV.
 */
const DATEV_AUTOMATIC_PURCHASE_ACCOUNTS = new Set([
  '3120',
  '3122',
  '3123',
  '3125',
  '3420',
  '3425',
  '3433',
  '3435',
  '5420',
  '5425',
  '5433',
  '5435',
  '5920',
  '5922',
  '5923',
  '5925',
])

export function isDatevAutomaticPurchaseAccount(account: string): boolean {
  return DATEV_AUTOMATIC_PURCHASE_ACCOUNTS.has(account.trim())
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
  onChange,
}: {
  legalEntityId: string
  purchaseExpenseAccount: string
  values: DatevPurchaseTaxFormValues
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
              <Input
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
        <Input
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
