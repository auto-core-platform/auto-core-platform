import * as React from 'react'
import { BadDebtAccountFields } from './legal-entities/bad-debt-account-fields'
import { RoundingAccountFields } from '@/components/settings/rounding-account-fields'
import { InfoHint } from '@/components/ui/info-hint'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { LegalEntityDeactivateDialog } from './legal-entity-deactivate-dialog'
import { RZL_PROFILE_CODE } from './accounting-export-target-label'
import { DatevPurchaseTaxSettings } from './datev-purchase-tax-settings'
import { BookingRowsSetting } from './booking-rows-setting'
import { DatevSupplyPeriodSetting } from './datev-supply-period-setting'
import {
  type AccountingMappingRule,
  type LegalEntityRecord,
  type SourceCategoryDefinition,
  useAccountingProfile,
  useCreateLegalEntity,
  useLegalEntities,
  useUpdateAccountingProfile,
  useUpdateLegalEntity,
} from '@/api/site-admin'
import { DocumentSaveIndicator } from '@/components/document-save/DocumentSaveIndicator'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
import { useDebouncedAutoSave, type DocumentSaveStatus } from '@/hooks/useDebouncedAutoSave'
import { guardedNavigation } from '@/lib/navigation-guard'
import {
  applySuggestedRevenueAccounts,
  countApplicableSuggestions,
  findCategoriesWithoutAccount,
} from './accounting-mapping-suggestions'
import { SettingsTabLoadingState } from '@/components/settings/settings-tab-shared'
import { useSelectedLegalEntity } from './useSelectedLegalEntity'
import {
  chartAfterSystemChange,
  keepSavedInvalidFields,
  profileSaveIndicatorStatus,
  useProfileFieldValidation,
} from './accounting-profile-field-validation'
import { ProfileInput } from './accounting-profile-input'
import { AccountingMappingRules } from './legal-entities/accounting-mapping-rules'
import {
  AccountingSystemFields,
  PurchaseExpenseAccountField,
  PurchaseCostTypeAccountFields,
  StockAdjustmentAccountFields, VehiclePurchaseAccountFields,
} from './legal-entities/accounting-profile-fields'
import { CustomerPaymentFields } from './legal-entities/customer-payment-fields'
import {
  DATEV_PROFILE_CODE,
  PROFILE_MAPPINGS_ANCHOR,
  type ProfileFormState,
  buildProfileUpdatePayload,
  findAccountingSystem,
  supportsPurchaseExpenseAccount,
  toProfileFormState,
  unsupportedProfileReasonKey,
  upsertMappingRule,
} from './legal-entities/accounting-profile-state'
import { LegalEntitiesList } from './legal-entities/legal-entities-list'
import { LegalEntityDetail } from './legal-entities/legal-entity-detail'
import { LegalEntityNameField } from './legal-entities/legal-entity-name-field'
import { ProfileReadinessBox } from './legal-entities/readiness-boxes'
import { RzlExportSettings } from './legal-entities/rzl-export-settings'
import { canCopyInto, copyAccountingSettings } from './legal-entities/accounting-mapping-copy'
import { CopyAccountingMappings } from './legal-entities/copy-accounting-mappings'

/**
 * Stays in this file: the compact-copy allowlist lists its `mappings.description` hint under this path,
 * and that baseline may only shrink, so the entry cannot move to another file.
 */
export function LegalEntityAccountingProfileForm({
  entity,
  onSaveStatusChange,
}: {
  entity: LegalEntityRecord
  onSaveStatusChange?: (status: DocumentSaveStatus) => void
}) {
  const { t } = useTranslation('settings')
  const { data: profile, isLoading } = useAccountingProfile(entity.id)
  const updateMutation = useUpdateAccountingProfile()
  const [form, setForm] = React.useState<ProfileFormState | null>(null)
  const [version, setVersion] = React.useState(1)
  const lastSavedRef = React.useRef('')
  // The stored form for rendering; `lastSavedRef` serves the save callback.
  const [savedForm, setSavedForm] = React.useState<ProfileFormState | null>(null)
  const updateMutationRef = React.useRef(updateMutation)
  const versionRef = React.useRef(1)
  const previousEntityIdRef = React.useRef(entity.id)
  const { fieldErrors, hasInvalidInput, toFieldError, clearRejected } = useProfileFieldValidation(
    form,
    entity.country_iso,
    savedForm,
  )

  React.useEffect(() => {
    updateMutationRef.current = updateMutation
  })

  React.useEffect(() => {
    if (!profile) {
      return
    }

    if (previousEntityIdRef.current !== entity.id) {
      const nextForm = toProfileFormState(profile)
      setForm(nextForm)
      setVersion(profile.version)
      versionRef.current = profile.version
      lastSavedRef.current = JSON.stringify(nextForm)
      setSavedForm(nextForm)
      previousEntityIdRef.current = entity.id
      return
    }

    if (!form) {
      const nextForm = toProfileFormState(profile)
      setForm(nextForm)
      setVersion(profile.version)
      versionRef.current = profile.version
      lastSavedRef.current = JSON.stringify(nextForm)
      setSavedForm(nextForm)
    }
  }, [entity.id, form, profile])

  const saveProfile = React.useCallback(
    async (snapshot: ProfileFormState, signal: AbortSignal) => {
      const sendable = keepSavedInvalidFields(snapshot, JSON.parse(lastSavedRef.current) as ProfileFormState)
      const serialized = JSON.stringify(sendable)
      if (serialized === lastSavedRef.current) {
        return
      }

      const updated = await updateMutationRef.current
        .mutateAsync(buildProfileUpdatePayload(entity.id, versionRef.current, sendable))
        .catch((error: unknown) => {
          throw toFieldError(error, sendable)
        })
      if (signal.aborted) {
        return
      }

      clearRejected()
      lastSavedRef.current = serialized
      setSavedForm(sendable)
      versionRef.current = updated.version
      setVersion(updated.version)
    },
    [clearRejected, entity.id, toFieldError],
  )

  const { saveStatus, triggerAutoSave, setUnsaveableInput } = useDebouncedAutoSave({
    save: saveProfile,
    shouldSave: () => true,
  })

  // After every change: the change itself resets the mark.
  React.useEffect(() => {
    setUnsaveableInput(hasInvalidInput)
  }, [form, hasInvalidInput, setUnsaveableInput])

  const shownStatus = profileSaveIndicatorStatus(saveStatus, fieldErrors)
  React.useEffect(() => {
    onSaveStatusChange?.(shownStatus)
  }, [onSaveStatusChange, shownStatus])

  const updateForm = (updater: (current: ProfileFormState) => ProfileFormState) => {
    setForm((current) => {
      if (!current) {
        return current
      }
      const next = updater(current)
      triggerAutoSave(next)
      return next
    })
  }

  const updateMappingField = (
    category: SourceCategoryDefinition,
    updates: Partial<AccountingMappingRule>,
  ) => {
    updateForm((current) => ({
      ...current,
      mappingRules: upsertMappingRule(current.mappingRules, category, updates),
    }))
  }

  if (isLoading || !profile || !form) {
    return (
      <SettingsTabLoadingState className="min-h-[160px] rounded-lg border bg-card p-6 shadow-sm" />
    )
  }

  const readiness = profile.mapping_readiness
  const unmappedCategories = findCategoriesWithoutAccount(
    profile.required_source_categories,
    form.mappingRules,
  )
  const applicableSuggestions = countApplicableSuggestions(
    profile.required_source_categories,
    form.mappingRules,
  )

  return (
    <div className="space-y-6 rounded-lg border bg-card p-6 shadow-sm">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="font-medium">{t('legalEntities.profile.title')}</h2>
        </div>
        <DocumentSaveIndicator status={shownStatus} />
      </div>

      <div className="rounded-md border border-border bg-muted/50 p-4">
        <ProfileReadinessBox
          readiness={readiness}
          unmappedCategories={unmappedCategories}
          unmappedTaxRates={profile.issuance_unmapped_tax_rates}
        />
      </div>

      {canCopyInto(profile) ? (
        <CopyAccountingMappings
          entity={entity}
          onCopy={(source) => updateForm((current) => copyAccountingSettings(current, source))}
        />
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor="profile-advisor-number">{t('legalEntities.profile.fields.advisorNumber')}</Label>
          <ProfileInput
            errors={fieldErrors}
            maxLength={32}
            id="profile-advisor-number"
            value={form.advisorNumber}
            onChange={(event) =>
              updateForm((current) => ({ ...current, advisorNumber: event.target.value }))
            }
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="profile-client-number">{t('legalEntities.profile.fields.clientNumber')}</Label>
          <ProfileInput
            errors={fieldErrors}
            maxLength={32}
            id="profile-client-number"
            value={form.clientNumber}
            onChange={(event) =>
              updateForm((current) => ({ ...current, clientNumber: event.target.value }))
            }
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="profile-account-length">{t('legalEntities.profile.fields.accountLength')}</Label>
          <ProfileInput
            errors={fieldErrors}
            id="profile-account-length"
            type="number"
            min={1}
            max={8}
            value={form.accountLength}
            onChange={(event) =>
              updateForm((current) => ({ ...current, accountLength: event.target.value }))
            }
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="profile-debtor-account">{t('legalEntities.profile.fields.defaultDebtorAccount')}</Label>
          <ProfileInput
            errors={fieldErrors}
            maxLength={16}
            id="profile-debtor-account"
            value={form.defaultDebtorAccount}
            onChange={(event) =>
              updateForm((current) => ({
                ...current,
                defaultDebtorAccount: event.target.value,
              }))
            }
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="profile-fiscal-year-start">{t('legalEntities.profile.fields.fiscalYearStartMonth')}</Label>
          <ProfileInput
            errors={fieldErrors}
            id="profile-fiscal-year-start"
            type="number"
            min={1}
            max={12}
            value={form.fiscalYearStartMonth}
            onChange={(event) =>
              updateForm((current) => ({
                ...current,
                fiscalYearStartMonth: event.target.value,
              }))
            }
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="profile-chart">{t('legalEntities.profile.fields.chart')}</Label>
          <ProfileInput
            errors={fieldErrors}
            maxLength={32}
            id="profile-chart"
            value={form.chart}
            onChange={(event) =>
              updateForm((current) => ({ ...current, chart: event.target.value }))
            }
          />
        </div>
        <AccountingSystemFields
          profileCode={form.profileCode}
          onSelect={(profileCode) =>
            updateForm((current) => ({
              ...current,
              profileCode,
              chart: chartAfterSystemChange(profileCode, current.chart, savedForm),
              formatVersion: findAccountingSystem(profileCode)?.formatVersion ?? current.formatVersion,
              isEnabled: current.profileCode === profileCode ? current.isEnabled : false,
            }))
          }
        />
      </div>

      {form.profileCode === DATEV_PROFILE_CODE && entity.country_iso === 'DE' ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between rounded-md border border-border p-4">
            <div>
              <p className="text-sm font-medium text-foreground">{t('legalEntities.profile.datev.title')}</p>
            </div>
            <Checkbox
              checked={form.isEnabled}
              onCheckedChange={(checked) =>
                updateForm((current) => ({ ...current, isEnabled: checked === true }))
              }
            />
          </div>
          <DatevSupplyPeriodSetting
            checked={form.datevSupplyPeriod}
            onChange={(datevSupplyPeriod) =>
              updateForm((current) => ({ ...current, datevSupplyPeriod }))
            }
          />
          <DatevPurchaseTaxSettings
            legalEntityId={entity.id}
            purchaseExpenseAccount={form.purchaseExpenseAccount}
            values={form.datevPurchaseTax}
            errors={fieldErrors}
            onChange={(patch) =>
              updateForm((current) => ({
                ...current,
                datevPurchaseTax: { ...current.datevPurchaseTax, ...patch },
              }))
            }
          />
        </div>
      ) : form.profileCode === RZL_PROFILE_CODE && entity.country_iso === 'AT' ? (
        <RzlExportSettings form={form} profile={profile} errors={fieldErrors} updateForm={updateForm} />
      ) : (
        <p className="text-sm text-muted-foreground">
          {t('legalEntities.profile.unsupported.lead', {
            reason: t(
              `legalEntities.profile.unsupported.${unsupportedProfileReasonKey(form.profileCode, entity.country_iso)}`,
            ),
          })}
        </p>
      )}

      {supportsPurchaseExpenseAccount(form.profileCode, entity.country_iso) ? (
        <>
          <PurchaseExpenseAccountField
            value={form.purchaseExpenseAccount}
            errors={fieldErrors}
            onChange={(purchaseExpenseAccount) =>
              updateForm((current) => ({ ...current, purchaseExpenseAccount }))
            }
          />
          <PurchaseCostTypeAccountFields
            values={form.purchaseCostTypeAccounts}
            errors={fieldErrors}
            onChange={(patch) =>
              updateForm((current) => ({
                ...current,
                purchaseCostTypeAccounts: { ...current.purchaseCostTypeAccounts, ...patch },
              }))
            }
          />
        </>
      ) : null}

      <BookingRowsSetting
        profileCode={form.profileCode}
        checked={form.bookingRowsPerLine}
        onChange={(bookingRowsPerLine) =>
          updateForm((current) => ({ ...current, bookingRowsPerLine }))
        }
      />

      <RoundingAccountFields
        systemCountry={findAccountingSystem(form.profileCode)?.country}
        account={form.roundingAccount}
        steuercode={form.roundingSteuercode}
        passThroughAccount={form.passThroughAccount}
        novaAccount={form.novaAccount}
        onChange={(patch) => updateForm((current) => ({ ...current, ...patch }))}
      />

      <BadDebtAccountFields
        profileCode={form.profileCode}
        values={form}
        errors={fieldErrors}
        onChange={(patch) => updateForm((current) => ({ ...current, ...patch }))}
      />

      <VehiclePurchaseAccountFields
        profileCode={form.profileCode}
        stockAccount={form.vehiclePurchaseStockAccount}
        sellerAccount={form.vehiclePurchaseSellerAccount}
        costAccounts={form}
        errors={fieldErrors}
        onChange={(patch) => updateForm((current) => ({ ...current, ...patch }))}
      />

      <CustomerPaymentFields
        profileCode={form.profileCode}
        values={form}
        errors={fieldErrors}
        onChange={(patch) => updateForm((current) => ({ ...current, ...patch }))}
      />

      <StockAdjustmentAccountFields
        profileCode={form.profileCode}
        stockAccount={form.stockAdjustmentStockAccount}
        counterAccount={form.stockAdjustmentAccount}
        errors={fieldErrors}
        onChange={(patch) => updateForm((current) => ({ ...current, ...patch }))}
      />

      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <h3 id={PROFILE_MAPPINGS_ANCHOR} className="font-medium">{t('legalEntities.profile.mappings.title')}</h3>
          <InfoHint label={t('legalEntities.profile.mappings.infoAria')}>
              {t('legalEntities.profile.mappings.description')}
            </InfoHint>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-auto min-h-11 w-full whitespace-normal sm:ml-auto sm:w-auto"
            disabled={applicableSuggestions === 0}
            onClick={() =>
              updateForm((current) => ({
                ...current,
                mappingRules: applySuggestedRevenueAccounts(
                  profile.required_source_categories,
                  current.mappingRules,
                ),
              }))
            }
          >
            {t('legalEntities.profile.mappings.applySuggested')}
          </Button>
        </div>
        <AccountingMappingRules
          requiredCategories={profile.required_source_categories}
          optionalCategories={profile.optional_source_categories}
          mappingRules={form.mappingRules}
          errors={fieldErrors}
          onUpdateMappingField={updateMappingField}
        />
      </div>

      <p className="text-xs text-muted-foreground">{t('legalEntities.profile.version', { version })}</p>
    </div>
  )
}

export function LegalEntitiesSettingsTab({ initialEntityId = null }: { initialEntityId?: string | null } = {}) {
  const { t } = useTranslation('settings')
  const { data: entities, isLoading } = useLegalEntities()
  const createMutation = useCreateLegalEntity()
  const updateMutation = useUpdateLegalEntity()
  const [name, setName] = React.useState('')
  const [countryIso, setCountryIso] = React.useState<'AT' | 'DE'>('AT')
  const { selectedEntityId, section, selectedEntity, setSelectedEntity, openEntity } =
    useSelectedLegalEntity(entities, initialEntityId)
  const [nameError, setNameError] = React.useState<string | null>(null)
  const [deactivateTarget, setDeactivateTarget] = React.useState<LegalEntityRecord | null>(null)

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault()
    if (createMutation.isPending) return
    if (!name.trim()) {
      setNameError(t('formErrors.nameRequired'))
      return
    }

    try {
      const created = await createMutation.mutateAsync({ name: name.trim(), countryIso })
      toast.success(t('legalEntities.toast.created'))
      setName('')
      guardedNavigation(() => {
        setSelectedEntity(created)
        openEntity(created.id, section)
      })
    } catch (error) {
      if (getErrorCode(error) === 'LEGAL_ENTITY_NAME_TAKEN') {
        setNameError(getErrorMessage(error, t('legalEntities.toast.createFailed')))
        return
      }
      toast.error(getErrorMessage(error, t('legalEntities.toast.createFailed')))
    }
  }

  /** Another entity replaces the form, so its waiting input is saved or asked about first. */
  const switchEntity = (id: string) => {
    if (id === selectedEntityId) return
    guardedNavigation(() => openEntity(id, section))
  }

  const existingByName = nameError
    ? (entities ?? []).find((entity) => entity.name === name.trim())
    : undefined

  const toggleActive = async (id: string, isActive: boolean) => {
    setDeactivateTarget(null)
    try {
      const updated = await updateMutation.mutateAsync({ id, isActive: !isActive })
      if (selectedEntityId === id) {
        setSelectedEntity(updated)
      }
      toast.success(
        isActive ? t('legalEntities.toast.deactivated') : t('legalEntities.toast.reactivated'),
      )
    } catch (error) {
      toast.error(getErrorMessage(error, t('legalEntities.toast.updateFailed')))
    }
  }

  if (isLoading) {
    return (
      <SettingsTabLoadingState className="min-h-[200px]" />
    )
  }

  return (
    <div className="space-y-6">
      <div className="rounded-lg border bg-card p-6 shadow-sm">
        <form onSubmit={handleCreate} noValidate className="grid gap-4 md:grid-cols-[1fr_160px_auto] md:items-end">
          <LegalEntityNameField
            value={name}
            error={nameError}
            existing={existingByName}
            onChange={(value) => {
              setName(value)
              setNameError(null)
            }}
            onOpenExisting={switchEntity}
          />
          <div className="grid gap-2">
            <div className="flex items-center gap-1.5">
              <Label htmlFor="legal-entity-country">{t('legalEntities.create.countryLabel')}</Label>
              <InfoHint label={t('legalEntities.create.countryInfoAria')}>
                  {t('legalEntities.create.countryInfo')}
                </InfoHint>
            </div>
            <Select value={countryIso} onValueChange={(value) => setCountryIso(value as 'AT' | 'DE')}>
              <SelectTrigger id="legal-entity-country">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="AT">{t('legalEntities.create.countryAt')}</SelectItem>
                <SelectItem value="DE">{t('legalEntities.create.countryDe')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Button type="submit" disabled={createMutation.isPending}>
            {t('legalEntities.create.submit')}
          </Button>
        </form>
      </div>

      <LegalEntitiesList
        entities={entities ?? []}
        selectedEntityId={selectedEntityId ?? null}
        isUpdating={updateMutation.isPending}
        onSelect={switchEntity}
        onToggleActive={(id, isActive) => {
          const target = (entities ?? []).find((entity) => entity.id === id)
          if (isActive && target) {
            setDeactivateTarget(target)
            return
          }
          void toggleActive(id, isActive)
        }}
      />
      {deactivateTarget ? (
        <LegalEntityDeactivateDialog
          entity={deactivateTarget}
          isPending={updateMutation.isPending}
          onConfirm={(entity) => void toggleActive(entity.id, true)}
          onClose={() => setDeactivateTarget(null)}
        />
      ) : null}

      {selectedEntity && selectedEntity.id === selectedEntityId ? (
        <LegalEntityDetail
          key={selectedEntity.id}
          entity={selectedEntity}
          section={section}
          onSaved={setSelectedEntity}
        />
      ) : null}
    </div>
  )
}
