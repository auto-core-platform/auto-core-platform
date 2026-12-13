import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { flattenLaborCategories, useLaborCategories } from '@/api/labor'
import {
  useCatalogProviderSettings,
  useUpdateCatalogProviderSettings,
} from '@/api/useCatalogProviderSettings'
import type { CatalogProviderSettings } from '@/api/types'
import { BrandMultiSelect } from '@/components/BrandMultiSelect'
import {
  commitSettingsTabMutation,
  SettingsLoadFailedState,
  SettingsSubmitRow,
  SettingsTabLoadingState,
  SettingsTabPanel,
} from '@/components/settings/settings-tab-shared'
import { SettingsSubsectionHeading } from '@/components/settings/SettingsSectionHeading'
import { AwMinutesExample, ConcernAwMinutesField, parseConcernAwMinutes } from '@/components/settings/aw-minutes-fields'
import { CatalogIntegrationStatus } from '@/components/settings/catalog-integration-status'
import { VehicleDataAdapterSelect } from '@/components/settings/vehicle-data-adapter-select'
import { Badge } from '@/components/ui/badge'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  CATALOG_ADAPTER_OPTIONS,
  OEM_CONCERN_CODES,
  OEM_CONCERN_LABELS,
  type OemConcernCode,
} from '@/constants/catalog-adapters'

type ConcernFormState = Record<OemConcernCode, number[]>

type SettingsFormState = {
  defaultIdentityAdapterId: string
  defaultPartsAftermarketAdapterId: string
  defaultLaborAftermarketAdapterId: string
  defaultLaborCategoryId: string
  awMinutes: number
  oemConcerns: ConcernFormState
  concernAwMinutes: Record<OemConcernCode, string>
}

const EMPTY_CONCERN_STATE: ConcernFormState = {
  BMW: [],
  MERCEDES: [],
  STELLANTIS: [],
}

function settingsToFormState(settings: CatalogProviderSettings): SettingsFormState {
  const oemConcerns = { ...EMPTY_CONCERN_STATE }
  const concernAwMinutes: Record<OemConcernCode, string> = { BMW: '', MERCEDES: '', STELLANTIS: '' }

  for (const concern of settings.oemConcerns) {
    const code = concern.code as OemConcernCode
    if (OEM_CONCERN_CODES.includes(code)) {
      oemConcerns[code] = concern.memberMakes.map((make) => make.id)
      concernAwMinutes[code] = concern.awMinutes == null ? '' : String(concern.awMinutes)
    }
  }

  return {
    defaultIdentityAdapterId: settings.defaultIdentityAdapterId ?? '',
    defaultPartsAftermarketAdapterId: settings.defaultPartsAftermarketAdapterId ?? '',
    defaultLaborAftermarketAdapterId: settings.defaultLaborAftermarketAdapterId ?? '',
    defaultLaborCategoryId: settings.defaultLaborCategoryId ?? '',
    awMinutes: settings.awMinutes,
    oemConcerns,
    concernAwMinutes,
  }
}

export function VehicleDataSettingsPanel() {
  const { t } = useTranslation('settings')
  const access = useAccess()
  const canManage = can(access, 'settings.catalog_provider.update')

  const {
    data: settings,
    isLoading: isLoadingSettings,
    isError: isSettingsError,
    refetch: refetchSettings,
  } = useCatalogProviderSettings({ enabled: canManage })
  const { data: laborCategoriesData, isLoading: isLoadingLaborCategories } = useLaborCategories()
  const updateMutation = useUpdateCatalogProviderSettings()

  const [formState, setFormState] = React.useState<SettingsFormState | null>(null)

  React.useEffect(() => {
    if (!settings || formState) return
    setFormState(settingsToFormState(settings))
  }, [formState, settings])

  const laborCategoryOptions = React.useMemo(
    () => flattenLaborCategories(laborCategoriesData),
    [laborCategoriesData],
  )

  const concernDetailsByCode = React.useMemo(() => {
    const map = new Map(settings?.oemConcerns.map((concern) => [concern.code, concern]))
    return map
  }, [settings?.oemConcerns])

  const hasUnsavedChanges = Boolean(
    settings && formState && JSON.stringify(formState) !== JSON.stringify(settingsToFormState(settings)),
  )

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!formState || !canManage) return

    if (!Number.isInteger(formState.awMinutes) || formState.awMinutes < 1) {
      toast.error(t('vehicleData.toast.awMinutesInvalid'))
      return
    }

    if (OEM_CONCERN_CODES.some((code) => parseConcernAwMinutes(formState.concernAwMinutes[code]) === undefined)) {
      toast.error(t('vehicleData.toast.awMinutesInvalid'))
      return
    }

    const payload = {
      defaultIdentityAdapterId: formState.defaultIdentityAdapterId || null,
      defaultPartsAftermarketAdapterId: formState.defaultPartsAftermarketAdapterId || null,
      defaultLaborAftermarketAdapterId: formState.defaultLaborAftermarketAdapterId || null,
      defaultLaborCategoryId: formState.defaultLaborCategoryId || null,
      awMinutes: formState.awMinutes,
      oemConcerns: OEM_CONCERN_CODES.map((code) => ({
        code,
        memberBrandIds: formState.oemConcerns[code],
        awMinutes: parseConcernAwMinutes(formState.concernAwMinutes[code]),
      })),
    }

    await commitSettingsTabMutation({
      mutateAsync: updateMutation.mutateAsync,
      payload,
      onSaved: (saved) => setFormState(settingsToFormState(saved)),
      successMessage: t('vehicleData.toast.saved'),
      failureMessage: t('vehicleData.toast.saveFailed'),
    })
  }

  const updateConcernMakes = (code: OemConcernCode, memberBrandIds: number[]) => {
    setFormState((previous) => {
      if (!previous) return previous
      return {
        ...previous,
        oemConcerns: {
          ...previous.oemConcerns,
          [code]: memberBrandIds,
        },
      }
    })
  }

  if (!canManage) {
    return (
      <p className='text-sm text-muted-foreground'>
        {t('vehicleData.noAccess')}
      </p>
    )
  }

  if (isSettingsError) {
    return (
      <SettingsLoadFailedState
        message={t('vehicleData.loadFailed')}
        onRetry={() => void refetchSettings()}
      />
    )
  }

  if (isLoadingSettings || isLoadingLaborCategories || !formState) {
    return (
      <SettingsTabLoadingState />
    )
  }

  return (
    <form onSubmit={handleSave} className='space-y-8'>
      <SettingsTabPanel
        title={t('vehicleData.catalog.title')}
        description={t('vehicleData.catalog.purpose')}
      >
        <div className='grid gap-4 md:grid-cols-2'>
          <VehicleDataAdapterSelect
            id='vehicle-identity-adapter'
            label={t('vehicleData.catalog.identityAdapter')}
            hint={t('vehicleData.catalog.identityAdapterHint')}
            value={formState.defaultIdentityAdapterId}
            options={CATALOG_ADAPTER_OPTIONS.identity}
            disabled={!canManage}
            onChange={(value) => {
              setFormState((previous) =>
                previous ? { ...previous, defaultIdentityAdapterId: value } : previous,
              )
            }}
          />
          <VehicleDataAdapterSelect
            id='vehicle-parts-aftermarket-adapter'
            label={t('vehicleData.catalog.partsAdapter')}
            hint={t('vehicleData.catalog.partsAdapterHint')}
            value={formState.defaultPartsAftermarketAdapterId}
            options={CATALOG_ADAPTER_OPTIONS.partsAftermarket}
            disabled={!canManage}
            onChange={(value) => {
              setFormState((previous) =>
                previous ? { ...previous, defaultPartsAftermarketAdapterId: value } : previous,
              )
            }}
          />
          <VehicleDataAdapterSelect
            id='vehicle-labor-aftermarket-adapter'
            label={t('vehicleData.catalog.laborAdapter')}
            hint={t('vehicleData.catalog.laborAdapterHint')}
            value={formState.defaultLaborAftermarketAdapterId}
            options={CATALOG_ADAPTER_OPTIONS.laborAftermarket}
            disabled={!canManage}
            onChange={(value) => {
              setFormState((previous) =>
                previous ? { ...previous, defaultLaborAftermarketAdapterId: value } : previous,
              )
            }}
          />
          <div className='space-y-2'>
            <div className='flex items-center gap-1'>
              <Label htmlFor='vehicle-default-labor-category'>{t('vehicleData.catalog.defaultLaborCategory')}</Label>
              <InfoHint label={t('vehicleData.catalog.defaultLaborCategoryInfoAria')}>
                {t('vehicleData.catalog.defaultLaborCategoryHint')}
              </InfoHint>
            </div>
            <Select
              value={formState.defaultLaborCategoryId || '__none__'}
              disabled={!canManage}
              onValueChange={(value) => {
                setFormState((previous) =>
                  previous
                    ? {
                        ...previous,
                        defaultLaborCategoryId: value === '__none__' ? '' : value,
                      }
                    : previous,
                )
              }}
            >
              <SelectTrigger id='vehicle-default-labor-category'>
                <SelectValue placeholder={t('vehicleData.catalog.selectLaborCategory')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='__none__'>{t('vehicleData.catalog.notConfigured')}</SelectItem>
                {laborCategoryOptions.map((category) => (
                  <SelectItem key={category.id} value={category.id}>
                    {category.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className='space-y-2'>
            <div className='flex items-center gap-1'>
              <Label htmlFor='vehicle-aw-minutes'>{t('vehicleData.catalog.awMinutes')}</Label>
              <InfoHint label={t('vehicleData.catalog.awMinutesInfoAria')}>
                {t('vehicleData.catalog.awMinutesHint')}
              </InfoHint>
            </div>
            <Input
              id='vehicle-aw-minutes'
              type='number'
              min={1}
              step={1}
              disabled={!canManage}
              value={formState.awMinutes}
              onChange={(event) => {
                const parsed = Number.parseInt(event.target.value, 10)
                setFormState((previous) =>
                  previous
                    ? { ...previous, awMinutes: Number.isNaN(parsed) ? 0 : parsed }
                    : previous,
                )
              }}
            />
            <AwMinutesExample minutes={formState.awMinutes} testId='vehicle-aw-minutes-example' />
          </div>
        </div>

        <CatalogIntegrationStatus
          identityConfigured={Boolean(settings?.defaultIdentityAdapterId)}
          hasUnsavedChanges={hasUnsavedChanges}
        />

        <div className='flex flex-wrap gap-2'>
          {settings?.hasIdentityCredential ? (
            <Badge variant='outline'>{t('vehicleData.catalog.badges.identity')}</Badge>
          ) : null}
          {settings?.hasPartsAftermarketCredential ? (
            <Badge variant='outline'>{t('vehicleData.catalog.badges.parts')}</Badge>
          ) : null}
          {settings?.hasLaborAftermarketCredential ? (
            <Badge variant='outline'>{t('vehicleData.catalog.badges.labor')}</Badge>
          ) : null}
        </div>
      </SettingsTabPanel>

      <SettingsTabPanel
        title={t('vehicleData.oemConcerns.title')}
        description={
          <span className='inline-flex items-center gap-1'>
            {t('vehicleData.oemConcerns.purpose')}
            <InfoHint label={t('vehicleData.oemConcerns.infoAria')}>
              {t('vehicleData.oemConcerns.hintText')}
            </InfoHint>
          </span>
        }
      >
        <div className='space-y-6'>
          {OEM_CONCERN_CODES.map((code) => {
            const concern = concernDetailsByCode.get(code)

            return (
              <div key={code} className='space-y-3 border rounded-md p-4'>
                <div className='flex flex-wrap items-center justify-between gap-2'>
                  <SettingsSubsectionHeading title={OEM_CONCERN_LABELS[code]} className='text-sm' />
                  <div className='flex flex-wrap gap-2'>
                    {concern?.hasPartsCredential ? (
                      <Badge variant='secondary'>{t('vehicleData.oemConcerns.partsCredential')}</Badge>
                    ) : null}
                    {concern?.hasLaborCredential ? (
                      <Badge variant='secondary'>{t('vehicleData.oemConcerns.laborCredential')}</Badge>
                    ) : null}
                  </div>
                </div>
                <BrandMultiSelect
                  value={formState.oemConcerns[code]}
                  onChange={(memberBrandIds) => updateConcernMakes(code, memberBrandIds)}
                  vehicleMakesOnly
                  disabled={!canManage}
                  ariaLabel={t('vehicleData.oemConcerns.memberMakesAria', { concern: OEM_CONCERN_LABELS[code] })}
                />
                <ConcernAwMinutesField
                  id={`vehicle-aw-minutes-${code}`}
                  value={formState.concernAwMinutes[code]}
                  tenantDefault={formState.awMinutes}
                  disabled={!canManage}
                  onChange={(value) =>
                    setFormState((previous) =>
                      previous
                        ? { ...previous, concernAwMinutes: { ...previous.concernAwMinutes, [code]: value } }
                        : previous,
                    )
                  }
                />
              </div>
            )
          })}
        </div>
      </SettingsTabPanel>

      {canManage ? (
        <SettingsSubmitRow pending={updateMutation.isPending} label={t('vehicleData.saveChanges')} />
      ) : null}
    </form>
  )
}
