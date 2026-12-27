import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NOVA_ACCOUNT_FIELD_ID, PASS_THROUGH_ACCOUNT_FIELD_ID, ROUNDING_ACCOUNT_FIELD_ID } from './rounding-account-anchor'

/** A blocker link ends here: the form loads after the navigation, so focus on mount. */
function focusIfLinked(node: HTMLInputElement | null) {
  if (!node || window.location.hash !== `#${node.id}`) return
  node.scrollIntoView?.({ block: 'center' })
  node.focus()
}

/** Posting account and non-VAT Steuercode for document rounding (AUT-2898). */
export function RoundingAccountFields({
  systemCountry,
  account,
  steuercode,
  passThroughAccount,
  novaAccount,
  onChange,
}: {
  /** Country of the selected accounting system; no system, no fields. */
  systemCountry: 'AT' | 'DE' | undefined
  account: string
  steuercode: string
  passThroughAccount: string
  novaAccount: string
  onChange: (patch: { roundingAccount?: string; roundingSteuercode?: string; passThroughAccount?: string; novaAccount?: string }) => void
}) {
  const { t } = useTranslation('settings')
  if (!systemCountry) return null
  return (
    <div className="grid max-w-sm gap-3">
      <div className="flex items-center gap-1.5">
        <h3 className="font-medium">{t('legalEntities.profile.rounding.title')}</h3>
        <InfoHint label={t('legalEntities.profile.rounding.infoAria')}>
          {t('legalEntities.profile.rounding.info')}
        </InfoHint>
      </div>
      <div className="grid gap-2">
        <Label htmlFor={ROUNDING_ACCOUNT_FIELD_ID}>{t('legalEntities.profile.rounding.accountLabel')}</Label>
        <Input
          ref={focusIfLinked}
          id={ROUNDING_ACCOUNT_FIELD_ID}
          className="min-h-11"
          inputMode="numeric"
          pattern="[0-9]{1,9}"
          maxLength={9}
          value={account}
          onChange={(event) => onChange({ roundingAccount: event.target.value })}
        />
      </div>
      {/* RZL and BMD (Austria) need the Steuercode; DATEV does not. */}
      {systemCountry === 'AT' ? (
        <div className="grid gap-2">
          <Label htmlFor="profile-rounding-steuercode">{t('legalEntities.profile.rounding.steuercodeLabel')}</Label>
          <Input
            id="profile-rounding-steuercode"
            className="min-h-11"
            inputMode="numeric"
            pattern="[0-9]{1,4}"
            maxLength={4}
            value={steuercode}
            onChange={(event) => onChange({ roundingSteuercode: event.target.value })}
          />
        </div>
      ) : null}
      <div className="grid gap-2">
        <Label htmlFor={PASS_THROUGH_ACCOUNT_FIELD_ID}>{t('legalEntities.profile.rounding.passThroughLabel')}</Label>
        <Input
          ref={focusIfLinked}
          id={PASS_THROUGH_ACCOUNT_FIELD_ID}
          className="min-h-11"
          inputMode="numeric"
          pattern="[0-9]{1,9}"
          maxLength={9}
          value={passThroughAccount}
          onChange={(event) => onChange({ passThroughAccount: event.target.value })}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor={NOVA_ACCOUNT_FIELD_ID}>{t('legalEntities.profile.rounding.novaLabel')}</Label>
        <Input
          ref={focusIfLinked}
          id={NOVA_ACCOUNT_FIELD_ID}
          className="min-h-11"
          inputMode="numeric"
          pattern="[0-9]{1,9}"
          maxLength={9}
          value={novaAccount}
          onChange={(event) => onChange({ novaAccount: event.target.value })}
        />
      </div>
    </div>
  )
}

/** Jump from a preview blocker to the field; roles without the profile form get no link. */
export function RoundingFieldLink({
  code,
  hidden,
  profilePath,
}: {
  code: string
  hidden: boolean | undefined
  /** Set when the form is on another page than the link. */
  profilePath?: string
}) {
  const { t } = useTranslation('settings')
  const fields: Partial<Record<string, { id: string; label: string }>> = {
    ROUNDING_ACCOUNT_MISSING: { id: ROUNDING_ACCOUNT_FIELD_ID, label: t('accountingExport.settingsLinks.roundingAccount') },
    PASS_THROUGH_ACCOUNT_MISSING: {
      id: PASS_THROUGH_ACCOUNT_FIELD_ID,
      label: t('accountingExport.settingsLinks.passThroughAccount'),
    },
    NOVA_ACCOUNT_MISSING: { id: NOVA_ACCOUNT_FIELD_ID, label: t('accountingExport.settingsLinks.novaAccount') },
  }
  const field = fields[code]
  if (!field || hidden) return null
  const hash = `#${field.id}`
  return (
    <Button asChild variant="link" className="mt-1 min-h-11 px-0 text-destructive">
      {profilePath ? <Link to={`${profilePath}${hash}`}>{field.label}</Link> : <a href={hash}>{field.label}</a>}
    </Button>
  )
}
