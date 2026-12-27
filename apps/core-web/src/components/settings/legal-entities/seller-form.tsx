import * as React from 'react'
import { InfoHint } from '@/components/ui/info-hint'
import { useTranslation } from 'react-i18next'
import { LegalEntityBankAccounts } from '../legal-entity-bank-accounts'
import { type LegalEntityRecord, useUpdateLegalEntity } from '@/api/site-admin'
import { DocumentSaveIndicator } from '@/components/document-save/DocumentSaveIndicator'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { useDebouncedAutoSave } from '@/hooks/useDebouncedAutoSave'
import { PurchaseLeaveDialog } from '@/pages/vehicle-stock/use-purchase-leave-guard'
import { useAutoSaveLeaveGuard } from '../useAutoSaveLeaveGuard'
import { i18n } from '@/lib/i18n'
import {
  adoptServerState,
  changedFields,
  createSaveQueue,
  saveSellerSnapshot,
} from '../legal-entity-seller-save'
import {
  validateSellerFields,
  type SellerFieldErrors,
  type SellerValidatedField,
} from '@/lib/legal-entity-seller-validation'
import { Textarea } from '@/components/ui/textarea'
import { parseSmallAmountLimit } from './small-amount-limit'
import { SmallAmountLimitField } from './small-amount-limit-field'
import { FiscalModeFields } from './fiscal-mode-fields'
import { SellerReadinessBox } from './readiness-boxes'
import { SellerPaymentTermsTextField } from './seller-payment-terms-text-field'
import { invoiceFieldMarker, taxIdentifierMarkers } from './seller-required-field'
import {
  SERVER_NORMALIZED_FIELDS,
  type SellerFormState,
  buildSellerUpdatePayload,
  getSellerRequiredErrors,
  keepSavedFiscalMode,
  keepSavedRequiredFields,
  fiscalModeBlocker,
  sellerFieldA11y,
  toFormState,
} from './seller-form-state'

function SellerNameField({
  value,
  error,
  onChange,
}: {
  value: string
  error: string | undefined
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('settings')
  return (
    <div className="grid gap-2 md:col-span-2">
      <Label htmlFor="seller-name" className={REQUIRED_LABEL_CLASS}>{t('legalEntities.seller.fields.legalName')}</Label>
      <Input
        id="seller-name"
        aria-required
        className="max-sm:min-h-11"
        aria-invalid={Boolean(error)}
        aria-describedby={error ? 'seller-name-error' : undefined}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {error ? (
        <p id="seller-name-error" role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}

function SellerFieldError({ field, errors }: { field: SellerValidatedField; errors: SellerFieldErrors }) {
  const code = errors[field]
  if (!code) return null
  return (
    <p id={`seller-${field}-error`} role="alert" className="text-xs text-destructive">
      {i18n.t(`errors:codes.${code}`)}
    </p>
  )
}

export function LegalEntitySellerForm({
  entity,
  onSaved,
}: {
  entity: LegalEntityRecord
  onSaved: (entity: LegalEntityRecord) => void
}) {
  const { t } = useTranslation('settings')
  const updateMutation = useUpdateLegalEntity()
  const [form, setForm] = React.useState<SellerFormState>(() => toFormState(entity))
  const lastSavedFormRef = React.useRef<SellerFormState>(toFormState(entity))
  /** The form as typed right now: a queued save reads it, not the snapshot from when it was triggered. */
  const formRef = React.useRef(form)
  const mountedRef = React.useRef(true)
  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  const writeForm = React.useCallback((next: SellerFormState) => {
    formRef.current = next
    setForm(next)
  }, [])
  const [serverErrors, setServerErrors] = React.useState<SellerFieldErrors>({})
  const serverErrorsRef = React.useRef(serverErrors)
  const updateMutationRef = React.useRef(updateMutation)

  React.useEffect(() => {
    updateMutationRef.current = updateMutation
    serverErrorsRef.current = serverErrors
  })

  const [enqueueSave] = React.useState(createSaveQueue)

  const saveSellerSettings = React.useCallback(
    () =>
      enqueueSave(async () => {
        const saved = lastSavedFormRef.current
        const outcome = await saveSellerSnapshot({
          snapshot: keepSavedFiscalMode(
            keepSavedRequiredFields(formRef.current, saved, t, entity.country_iso),
            saved,
          ),
          saved,
          country: entity.country_iso,
          serverErrors: serverErrorsRef.current,
          send: async (sendable) => {
            const changes = changedFields(
              buildSellerUpdatePayload(entity.id, sendable, entity.country_iso),
              buildSellerUpdatePayload(entity.id, saved, entity.country_iso),
            )
            // Only the id left: nothing but surrounding blanks differs.
            return Object.keys(changes).length > 1 ? updateMutationRef.current.mutateAsync(changes) : null
          },
          onServerIssues: (issues) => {
            // Also in the ref: a leave request waiting for this save reads it before the next render.
            serverErrorsRef.current = { ...serverErrorsRef.current, ...issues }
            setServerErrors((current) => ({ ...current, ...issues }))
          },
        })
        if (!outcome?.result) {
          return
        }
        const { sent, result } = outcome
        const adopt = (current: SellerFormState) =>
          adoptServerState({
            current,
            sent,
            saved,
            server: toFormState(result),
            normalized: SERVER_NORMALIZED_FIELDS,
          })
        // Also when a newer save is already waiting: the server has stored this one.
        lastSavedFormRef.current = adopt(sent)
        writeForm(adopt(formRef.current))
        // Also when a newer save is waiting, which may have nothing left to send.
        if (mountedRef.current) {
          onSaved(result)
        }
      }),
    [enqueueSave, entity.country_iso, entity.id, onSaved, t, writeForm],
  )

  const requiredErrors = getSellerRequiredErrors(form, t)

  const { saveStatus, triggerAutoSave, flush, hasPendingSave } = useDebouncedAutoSave<SellerFormState>({
    save: saveSellerSettings,
    // useAutoSaveLeaveGuard saves or asks before this form goes away (AUT-3390).
    saveOnLeave: false,
  })

  const fieldErrors: SellerFieldErrors = { ...serverErrors, ...validateSellerFields(form, entity.country_iso) }
  const hasFieldErrors = Object.keys({ ...fieldErrors, ...requiredErrors }).length > 0
  const leaveGuard = useAutoSaveLeaveGuard({
    flush,
    hasPendingSave,
    saveFailed: saveStatus === 'error',
    isInputInvalid: () =>
      Object.keys(validateSellerFields(form, entity.country_iso)).length > 0 ||
      Object.keys(serverErrorsRef.current).length > 0 ||
      // A refused fiscal mode is never saved.
      parseSmallAmountLimit(form.smallAmountLimit, entity.country_iso, i18n.language) === undefined ||
      (fiscalModeBlocker(form) !== null && form.rksvMode !== lastSavedFormRef.current.rksvMode) ||
      // An untouched stored gap loses nothing on leaving; a typed one is never saved.
      (Object.keys(requiredErrors).length > 0 && JSON.stringify(form) !== JSON.stringify(lastSavedFormRef.current)),
  })

  const updateField = <K extends keyof SellerFormState>(key: K, value: SellerFormState[K]) => {
    setServerErrors((current) => {
      if (!(key in current)) return current
      const rest = { ...current }
      delete rest[key as SellerValidatedField]
      return rest
    })
    const next = { ...formRef.current, [key]: value }
    writeForm(next)
    triggerAutoSave(next)
  }

  const readiness = entity.seller_readiness
  const address = invoiceFieldMarker(true)
  const taxMarkers = taxIdentifierMarkers(entity.country_iso, form)

  return (
    <div className="space-y-6 rounded-lg border bg-card p-6 shadow-sm">
      <PurchaseLeaveDialog
        namespace="settings"
        open={leaveGuard.dialogOpen}
        onCancel={leaveGuard.cancel}
        onDiscard={leaveGuard.discard}
      />
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-1.5">
          <h2 className="font-medium">{entity.name}</h2>
          <InfoHint label={t('legalEntities.seller.countryInfoAria')}>
              {t('legalEntities.seller.countryInfo')}
            </InfoHint>
        </div>
        <DocumentSaveIndicator status={saveStatus} />
      </div>
      {hasFieldErrors ? (
        <p role="status" className="text-xs text-destructive">
          {t('legalEntities.seller.invalidFieldsNotSaved')}
        </p>
      ) : null}

      <div className="rounded-md border border-border bg-muted/50 p-4">
        <SellerReadinessBox readiness={readiness} countryIso={entity.country_iso} />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <SellerNameField
          value={form.name}
          error={requiredErrors.name}
          onChange={(value) => updateField('name', value)}
        />

        <div className="grid gap-2">
          <Label htmlFor="seller-street" className={address.label}>{t('legalEntities.seller.fields.street')}</Label>
          <Input
            id="seller-street"
            {...address.input}
            value={form.addressStreet}
            onChange={(event) => updateField('addressStreet', event.target.value)}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="seller-line2">{t('legalEntities.seller.fields.line2')}</Label>
          <Input
            id="seller-line2"
            value={form.addressLine2}
            onChange={(event) => updateField('addressLine2', event.target.value)}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="seller-zip" className={address.label}>{t('legalEntities.seller.fields.zip')}</Label>
          <Input
            id="seller-zip"
            {...address.input}
            value={form.addressZip}
            onChange={(event) => updateField('addressZip', event.target.value)}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="seller-city" className={address.label}>{t('legalEntities.seller.fields.city')}</Label>
          <Input
            id="seller-city"
            {...address.input}
            value={form.addressCity}
            onChange={(event) => updateField('addressCity', event.target.value)}
          />
        </div>

        <div className="grid gap-2">
          <Label htmlFor="seller-tax-number" className={taxMarkers.taxNumber.label}>
            {entity.country_iso === 'DE'
              ? t('legalEntities.seller.fields.taxNumberDe')
              : t('legalEntities.seller.fields.taxNumber')}
          </Label>
          <Input
            id="seller-tax-number"
            value={form.taxNumber}
            onChange={(event) => updateField('taxNumber', event.target.value)}
            {...sellerFieldA11y('taxNumber', fieldErrors)}
            {...taxMarkers.taxNumber.input}
          />
          <SellerFieldError field="taxNumber" errors={fieldErrors} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="seller-vat-id" className={taxMarkers.vatId.label}>
            {entity.country_iso === 'AT'
              ? t('legalEntities.seller.fields.vatIdAt')
              : t('legalEntities.seller.fields.vatIdDe')}
          </Label>
          <Input
            id="seller-vat-id"
            value={form.vatId}
            onChange={(event) => updateField('vatId', event.target.value)}
            {...sellerFieldA11y('vatId', fieldErrors)}
            {...taxMarkers.vatId.input}
          />
          <SellerFieldError field="vatId" errors={fieldErrors} />
          {entity.country_iso === 'DE' ? (
            <p className="text-xs text-muted-foreground">{t('legalEntities.seller.oneTaxIdentifier')}</p>
          ) : null}
        </div>

        <div className="grid gap-2">
          <Label htmlFor="seller-iban">{t('legalEntities.seller.fields.iban')}</Label>
          <Input
            id="seller-iban"
            value={form.iban}
            onChange={(event) => updateField('iban', event.target.value)}
            {...sellerFieldA11y('iban', fieldErrors)}
          />
          <SellerFieldError field="iban" errors={fieldErrors} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="seller-bic">{t('legalEntities.seller.fields.bic')}</Label>
          <Input
            id="seller-bic"
            value={form.bic}
            onChange={(event) => updateField('bic', event.target.value)}
            {...sellerFieldA11y('bic', fieldErrors)}
          />
          <SellerFieldError field="bic" errors={fieldErrors} />
        </div>
        <div className="grid gap-2 md:col-span-2">
          <Label htmlFor="seller-bank-name">{t('legalEntities.seller.fields.bankName')}</Label>
          <Input
            id="seller-bank-name"
            value={form.bankName}
            onChange={(event) => updateField('bankName', event.target.value)}
          />
        </div>
        <LegalEntityBankAccounts legalEntityId={entity.id} />

        <div className="grid gap-2">
          <Label htmlFor="seller-email">{t('legalEntities.seller.fields.email')}</Label>
          <Input
            id="seller-email"
            type="email"
            value={form.email}
            onChange={(event) => updateField('email', event.target.value)}
            {...sellerFieldA11y('email', fieldErrors)}
          />
          <SellerFieldError field="email" errors={fieldErrors} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="seller-phone">{t('legalEntities.seller.fields.phone')}</Label>
          <Input
            id="seller-phone"
            type="tel"
            autoComplete="tel"
            value={form.phone}
            onChange={(event) => updateField('phone', event.target.value)}
          />
        </div>

        <div className="grid gap-2">
          <Label htmlFor="seller-registration-number">{t('legalEntities.seller.fields.registrationNumber')}</Label>
          <Input
            id="seller-registration-number"
            value={form.registrationNumber}
            onChange={(event) => updateField('registrationNumber', event.target.value)}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="seller-registration-court">{t('legalEntities.seller.fields.registrationCourt')}</Label>
          <Input
            id="seller-registration-court"
            value={form.registrationCourt}
            onChange={(event) => updateField('registrationCourt', event.target.value)}
          />
        </div>

        <div className="grid gap-2 md:col-span-2">
          <Label htmlFor="seller-representatives">{t('legalEntities.seller.fields.representatives')}</Label>
          <Textarea
            id="seller-representatives"
            className="min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            value={form.representatives}
            onChange={(event) => updateField('representatives', event.target.value)}
          />
        </div>

        <FiscalModeFields
          country={entity.country_iso}
          form={form}
          onModeChange={(value) => updateField('rksvMode', value)}
          onTaxationChange={(value) => updateField('vatTaxation', value)}
        />

        <SmallAmountLimitField
          country={entity.country_iso}
          value={form.smallAmountLimit}
          onChange={(value) => updateField('smallAmountLimit', value)}
        />

        <div className="grid gap-2">
          <Label htmlFor="seller-payment-days" className={REQUIRED_LABEL_CLASS}>{t('legalEntities.seller.fields.paymentTermsDays')}</Label>
          <Input
            id="seller-payment-days"
            type="number"
            min={0}
            max={365}
            aria-required
            className="max-sm:min-h-11"
            aria-invalid={Boolean(requiredErrors.paymentTermsDays)}
            aria-describedby={requiredErrors.paymentTermsDays ? 'seller-payment-days-error' : undefined}
            value={form.paymentTermsDays}
            onChange={(event) => updateField('paymentTermsDays', event.target.value)}
          />
          {requiredErrors.paymentTermsDays ? (
            <p id="seller-payment-days-error" role="alert" className="text-xs text-destructive">
              {requiredErrors.paymentTermsDays}
            </p>
          ) : null}
        </div>
        <SellerPaymentTermsTextField
          value={form.paymentTermsText}
          termDays={form.paymentTermsDays}
          onChange={(value) => updateField('paymentTermsText', value)}
        />
      </div>
    </div>
  )
}
