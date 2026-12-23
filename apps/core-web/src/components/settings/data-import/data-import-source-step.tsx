import { useTranslation } from 'react-i18next'
import { InfoHint } from '@/components/ui/info-hint'
import { Download } from 'lucide-react'

import type { ImportSource } from '@/api/imports'
import { formatImportEntityTypeLabel } from '@/lib/i18n/enum-labels'
import { toImportEntityTypeUi } from '@/lib/i18n/enum-registry'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

import type { ImportEntityTypeUi } from './import-field-labels'

export type DataImportSourceStepProps = {
  entityType: ImportEntityTypeUi
  entityTypes: ImportEntityTypeUi[]
  onEntityTypeChange: (entityType: ImportEntityTypeUi) => void
  entityTypesFailed: boolean
  onRetryEntityTypes: () => void
  sourceSystem: string
  onSourceSystemChange: (sourceSystem: string) => void
  sources: ImportSource[]
  sourcesFailed: boolean
  onRetrySources: () => void
  selectedVendorId: string
  onVendorChange: (vendorId: string) => void
  vendors: { id: string; name: string }[]
  templateFields?: TemplateField[]
  onDownloadTemplate: () => void
  onContinue: () => void
  onManageSources: () => void
}

type TemplateField = { key: string; label_de?: string; required: boolean }

function TemplateFieldsHint(props: { fields?: TemplateField[]; entityType: ImportEntityTypeUi }) {
  const { t, i18n } = useTranslation('settings')
  const fields = props.fields ?? []
  if (fields.length === 0) return null
  const name = (field: TemplateField) => (i18n.language.startsWith('de') && field.label_de ? field.label_de : field.key)
  const required = fields.filter((field) => field.required).map(name)
  return (
    <InfoHint label={t('dataImport.source.templateFieldsInfo')}>
      <p>{t('dataImport.source.templateFields', { fields: fields.map(name).join(', ') })}</p>
      {required.length > 0 ? (
        <p>{t('dataImport.source.templateRequired', { fields: required.join(', ') })}</p>
      ) : null}
      <p className="font-medium">{t('dataImport.source.templateAllowedValues')}</p>
      <p>{t(`dataImport.source.allowedValues.${props.entityType}`)}</p>
      <p>{t('dataImport.source.templateDateFormat')}</p>
    </InfoHint>
  )
}

/** Wizard step 1: entity, source system and vendor of the import. */
export function DataImportSourceStep(props: DataImportSourceStepProps) {
  const { t } = useTranslation(['settings', 'common'])
  const hasSelectedSource = props.sources.some((source) => source.key === props.sourceSystem)

  return (
    <section className="space-y-4" aria-labelledby="import-step-source">
      <div className="flex items-center gap-1.5">
        <h2 id="import-step-source" className="font-medium">
          {t('dataImport.source.title')}
        </h2>
        <InfoHint label={t('dataImport.consent.infoAria')}>
            <p className="font-medium">{t('dataImport.consent.title')}</p>
            <p>{t('dataImport.consent.description')}</p>
          </InfoHint>
      </div>
      <div className="grid gap-4 md:grid-cols-2 max-w-2xl">
        <div className="space-y-2">
          <Label htmlFor="import-entity">{t('dataImport.source.entityLabel')}</Label>
          <Select
            value={props.entityType}
            onValueChange={(value) => props.onEntityTypeChange(toImportEntityTypeUi(value))}
          >
            <SelectTrigger
              id="import-entity"
              aria-describedby={props.entityTypesFailed ? 'import-entity-error' : undefined}
            >
              <SelectValue>{formatImportEntityTypeLabel(props.entityType)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {props.entityTypes.map((value) => (
                <SelectItem key={value} value={value}>
                  {formatImportEntityTypeLabel(value)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {props.entityTypesFailed ? (
            <div className="flex flex-wrap items-center gap-2">
              <p id="import-entity-error" className="text-sm text-destructive">
                {t('dataImport.source.entityTypesLoadFailed')}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={props.onRetryEntityTypes}
              >
                {t('common:actions.retry')}
              </Button>
            </div>
          ) : null}
        </div>
        <div className="space-y-2">
          <Label htmlFor="import-source">{t('dataImport.source.sourceSystemLabel')}</Label>
          <Select
            value={props.sourceSystem}
            onValueChange={(value) => props.onSourceSystemChange(value)}
            disabled={props.sources.length === 0}
          >
            <SelectTrigger
              id="import-source"
              aria-describedby={props.sourcesFailed ? 'import-source-error' : undefined}
            >
              <SelectValue placeholder={t('dataImport.source.sourceSystemPlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              {props.sources.map((source) => (
                <SelectItem key={source.id} value={source.key}>
                  {source.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {props.sourcesFailed ? (
            <div className="flex flex-wrap items-center gap-2">
              <p id="import-source-error" className="text-sm text-destructive">
                {t('dataImport.sources.loadFailed')}
              </p>
              <Button type="button" variant="outline" size="sm" onClick={props.onRetrySources}>
                {t('common:actions.retry')}
              </Button>
            </div>
          ) : props.sources.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {t('dataImport.source.noSources')}
            </p>
          ) : null}
          <Button
            type="button"
            variant="link"
            className="h-auto min-h-11 justify-start p-0 sm:min-h-0"
            onClick={props.onManageSources}
          >
            {t('dataImport.source.manageSources')}
          </Button>
        </div>
        {props.entityType === 'SUPPLIER_PRICE_LIST' ? (
          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="import-vendor">{t('dataImport.source.vendorLabel')}</Label>
            <Select
              value={props.selectedVendorId || '__none__'}
              onValueChange={(value) => props.onVendorChange(value === '__none__' ? '' : value)}
            >
              <SelectTrigger id="import-vendor" aria-label={t('dataImport.source.vendorAria')}>
                <SelectValue placeholder={t('dataImport.source.vendorPlaceholder')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">{t('dataImport.source.vendorPlaceholder')}</SelectItem>
                {props.vendors.map((vendor) => (
                  <SelectItem key={vendor.id} value={vendor.id}>
                    {vendor.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <div className="flex items-center gap-1 max-sm:gap-4">
          <Button type="button" variant="outline" onClick={props.onDownloadTemplate}>
            <Download className="mr-2 h-4 w-4" />
            {t('dataImport.source.downloadTemplate')}
          </Button>
          <TemplateFieldsHint fields={props.templateFields} entityType={props.entityType} />
        </div>
        <Button
          type="button"
          disabled={
            (props.entityType === 'SUPPLIER_PRICE_LIST' && !props.selectedVendorId) ||
            !hasSelectedSource
          }
          onClick={props.onContinue}
        >
          {t('dataImport.source.continue')}
        </Button>
      </div>
    </section>
  )
}
