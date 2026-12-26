import { InfoHint } from '@/components/ui/info-hint'
import { useTranslation } from 'react-i18next'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { PURCHASE_COST_TYPES } from '@/features/purchase-bills/cost-type'
import { costTypeAccountInputId, type ProfileFieldErrors } from '../accounting-profile-field-validation'
import { ProfileInput } from '../accounting-profile-input'
import { ACCOUNTING_SYSTEMS, findAccountingSystem, type CostTypeAccountValues } from './accounting-profile-state'

export function AccountingSystemFields({
  profileCode,
  onSelect,
}: {
  profileCode: string
  onSelect: (profileCode: string) => void
}) {
  const { t } = useTranslation('settings')
  const known = findAccountingSystem(profileCode)
  return (
    <div className="grid gap-2 md:col-span-2">
      <Label htmlFor="profile-system">{t('legalEntities.profile.fields.system')}</Label>
      <Select value={profileCode === '' ? undefined : profileCode} onValueChange={onSelect}>
        <SelectTrigger id="profile-system" className="min-h-11">
          <SelectValue placeholder={t('legalEntities.profile.system.placeholder')} />
        </SelectTrigger>
        <SelectContent>
          {ACCOUNTING_SYSTEMS.map((system) => (
            <SelectItem key={system.key} value={system.profileCode}>
              {t(`legalEntities.profile.system.options.${system.key}`)}
            </SelectItem>
          ))}
          {profileCode !== '' && !known ? (
            <SelectItem value={profileCode} disabled>
              {t('legalEntities.profile.system.other')}
            </SelectItem>
          ) : null}
        </SelectContent>
      </Select>
    </div>
  )
}

export function PurchaseExpenseAccountField({
  value,
  errors: fieldErrors,
  onChange,
}: {
  value: string
  errors: ProfileFieldErrors
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('settings')
  return (
    <div className="grid max-w-sm gap-2">
      <div className="flex items-center gap-1.5">
        <Label htmlFor="profile-purchase-expense-account">
          {t('legalEntities.profile.purchaseExpenseAccount.label')}
        </Label>
        <InfoHint label={t('legalEntities.profile.purchaseExpenseAccount.infoAria')}>
          {t('legalEntities.profile.purchaseExpenseAccount.info')}
        </InfoHint>
      </div>
      <ProfileInput
        errors={fieldErrors}
        id="profile-purchase-expense-account"
        inputMode="numeric"
        pattern="[0-9]{1,9}"
        maxLength={9}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  )
}

/** AUT-3274: one account per cost type; an empty one books on the expense account above. */
export function PurchaseCostTypeAccountFields({
  values,
  errors: fieldErrors,
  onChange,
}: {
  values: CostTypeAccountValues
  errors: ProfileFieldErrors
  onChange: (patch: Partial<CostTypeAccountValues>) => void
}) {
  const { t } = useTranslation('settings')
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1.5">
        <h3 className="font-medium">{t('legalEntities.profile.costTypeAccounts.title')}</h3>
        <InfoHint label={t('legalEntities.profile.costTypeAccounts.infoAria')}>
          {t('legalEntities.profile.costTypeAccounts.info')}
        </InfoHint>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {PURCHASE_COST_TYPES.map((type) => (
          <div key={type} className="grid gap-2">
            <Label htmlFor={costTypeAccountInputId(type)}>{t(`legalEntities.profile.costTypeAccounts.fields.${type}`)}</Label>
            <ProfileInput errors={fieldErrors} id={costTypeAccountInputId(type)} inputMode="numeric" pattern="[0-9]{1,9}" maxLength={9} value={values[type]} onChange={(event) => onChange({ [type]: event.target.value })} />
          </div>
        ))}
      </div>
    </div>
  )
}

type VehicleCostAccountKey = 'vehicleWorkAccount' | 'vehicleExternalCostAccount' | 'vehicleCostOfSaleAccount'

const VEHICLE_COST_ACCOUNT_FIELDS = [
  { key: 'vehicleWorkAccount', id: 'profile-vehicle-work-account', labelKey: 'legalEntities.profile.vehicleAccounts.workLabel' },
  { key: 'vehicleExternalCostAccount', id: 'profile-vehicle-external-account', labelKey: 'legalEntities.profile.vehicleAccounts.externalLabel' },
  { key: 'vehicleCostOfSaleAccount', id: 'profile-vehicle-cost-of-sale-account', labelKey: 'legalEntities.profile.vehicleAccounts.costOfSaleLabel' },
] as const

export function VehiclePurchaseAccountFields({
  profileCode,
  stockAccount,
  sellerAccount,
  costAccounts,
  errors: fieldErrors,
  onChange,
}: {
  profileCode: string
  stockAccount: string
  sellerAccount: string
  costAccounts: Record<VehicleCostAccountKey, string>
  errors: ProfileFieldErrors
  onChange: (
    patch: Partial<Record<'vehiclePurchaseStockAccount' | 'vehiclePurchaseSellerAccount' | VehicleCostAccountKey, string>>,
  ) => void
}) {
  const { t } = useTranslation('settings')
  if (!findAccountingSystem(profileCode)) return null
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1.5">
        <h3 className="font-medium">{t('legalEntities.profile.vehicleAccounts.title')}</h3>
        <InfoHint label={t('legalEntities.profile.vehicleAccounts.infoAria')}>
          {t('legalEntities.profile.vehicleAccounts.info')}
        </InfoHint>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor="profile-vehicle-stock-account">{t('legalEntities.profile.vehicleAccounts.stockLabel')}</Label>
          <ProfileInput errors={fieldErrors} id="profile-vehicle-stock-account" inputMode="numeric" pattern="[0-9]{1,9}" maxLength={9} value={stockAccount} onChange={(event) => onChange({ vehiclePurchaseStockAccount: event.target.value })} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="profile-vehicle-seller-account">{t('legalEntities.profile.vehicleAccounts.sellerLabel')}</Label>
          <ProfileInput errors={fieldErrors} id="profile-vehicle-seller-account" inputMode="numeric" pattern="[0-9]{1,9}" maxLength={9} value={sellerAccount} onChange={(event) => onChange({ vehiclePurchaseSellerAccount: event.target.value })} />
        </div>
        {VEHICLE_COST_ACCOUNT_FIELDS.map(({ key, id, labelKey }) => (
          <div key={key} className="grid gap-2">
            <Label htmlFor={id}>{t(labelKey)}</Label>
            <ProfileInput errors={fieldErrors} id={id} inputMode="numeric" pattern="[0-9]{1,9}" maxLength={9} value={costAccounts[key]} onChange={(event) => onChange({ [key]: event.target.value })} />
          </div>
        ))}
      </div>
    </div>
  )
}

export function StockAdjustmentAccountFields({
  profileCode,
  stockAccount,
  counterAccount,
  errors: fieldErrors,
  onChange,
}: {
  profileCode: string
  stockAccount: string
  counterAccount: string
  errors: ProfileFieldErrors
  onChange: (patch: { stockAdjustmentStockAccount?: string; stockAdjustmentAccount?: string }) => void
}) {
  const { t } = useTranslation('settings')
  if (!findAccountingSystem(profileCode)) return null
  return (
    <div className="grid max-w-sm gap-3">
      <div className="flex items-center gap-1.5">
        <h3 className="font-medium">{t('legalEntities.profile.stockAccounts.title')}</h3>
        <InfoHint label={t('legalEntities.profile.stockAccounts.infoAria')}>
          {t('legalEntities.profile.stockAccounts.info')}
        </InfoHint>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="profile-stock-adjustment-stock-account">
          {t('legalEntities.profile.stockAccounts.stockLabel')}
        </Label>
        <ProfileInput
          errors={fieldErrors}
          id="profile-stock-adjustment-stock-account"
          inputMode="numeric"
          pattern="[0-9]{1,9}"
          maxLength={9}
          value={stockAccount}
          onChange={(event) => onChange({ stockAdjustmentStockAccount: event.target.value })}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="profile-stock-adjustment-account">
          {t('legalEntities.profile.stockAccounts.counterLabel')}
        </Label>
        <ProfileInput
          errors={fieldErrors}
          id="profile-stock-adjustment-account"
          inputMode="numeric"
          pattern="[0-9]{1,9}"
          maxLength={9}
          value={counterAccount}
          onChange={(event) => onChange({ stockAdjustmentAccount: event.target.value })}
        />
      </div>
    </div>
  )
}
