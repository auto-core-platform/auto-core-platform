import { Download } from 'lucide-react'
import { RrpBasisSelect } from './data-import-rrp-basis-select'
import { useTranslation } from 'react-i18next'

import type { ImportJob } from '@/api/imports'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { formatCurrency, formatDate, formatNumber } from '@/lib/format'

import type { ImportEntityTypeUi } from './import-field-labels'
import type { ImportRowFilter, ImportWizardOptions } from './import-wizard-logic'

type SupplierPanelsProps = {
  entityType: ImportEntityTypeUi
  job: ImportJob
  options: ImportWizardOptions
  onOptionsChange: (patch: Partial<ImportWizardOptions>) => void
  supplierOptionChanged: boolean
  priceJumps: {
    acceptAll: boolean
    acceptedRowNumbers: number[]
    flaggedCount: number
    onAcceptAllChange: (checked: boolean) => void
    onToggleAcceptAll: () => void
  }
}

export function DataImportCustomFieldCounts({ job }: { job: ImportJob }) {
  const { t } = useTranslation(['settings', 'common'])
  const counts = job.totals.custom_field_counts
  if (!counts || Object.keys(counts).length === 0) {
    return null
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted-foreground">{t('dataImport.dryRun.customFields.title')}:</span>
      {Object.entries(counts).map(([field, count]) => (
        <Badge key={field} variant="outline">
          {t('dataImport.dryRun.customFields.entry', {
            field,
            count: formatNumber(count),
          })}
        </Badge>
      ))}
    </div>
  )
}

/** Opening stock: the day it counts from and the value of the rows without errors, to check before applying. */
function OpeningStockValue({ job }: { job: ImportJob }) {
  const { t } = useTranslation('settings')
  const value = job.totals.stock_value
  if (!value) return null
  const day = (job.options as ImportWizardOptions | undefined)?.cutover_date
  return (
    <div className="flex flex-wrap gap-x-4 text-sm font-medium">
      {day ? <p>{t('dataImport.dryRun.totals.cutoverDate', { value: formatDate(day) })}</p> : null}
      <p data-testid="opening-stock-value">
        {t('dataImport.dryRun.totals.stockValue', { value: formatCurrency(Number(value.total)) })}
      </p>
    </div>
  )
}

/** Opening stock: rows refused because an opening of another cutover date is still in stock. */
function OpeningOtherDateNotice({ job }: { job: ImportJob }) {
  const { t } = useTranslation('settings')
  const other = job.totals.opening_other_date
  if (!other) return null
  return (
    <p className="text-sm text-destructive" data-testid="opening-other-date">
      {t('dataImport.dryRun.totals.openingOtherDate', {
        dates: other.cutover_dates.join(', '),
        value: formatNumber(other.rows),
      })}
    </p>
  )
}

export function DataImportDryRunTotalsBadges({ job }: { job: ImportJob }) {
  const { t } = useTranslation(['settings', 'common'])
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Badge variant="outline">
          {t('dataImport.dryRun.totals.rows', { value: formatNumber(job.totals.rows) })}
        </Badge>
        <Badge className="bg-success/15 text-success hover:bg-success/15">
          {t('dataImport.dryRun.totals.create', { value: formatNumber(job.totals.create) })}
        </Badge>
        <Badge className="bg-info/15 text-info hover:bg-info/15">
          {t('dataImport.dryRun.totals.update', { value: formatNumber(job.totals.update) })}
        </Badge>
        <Badge variant="secondary">
          {t('dataImport.dryRun.totals.skip', { value: formatNumber(job.totals.skip) })}
        </Badge>
        {job.totals.shared_email ? (
          <Badge variant="outline">
            {t('dataImport.dryRun.totals.sharedEmail', { value: formatNumber(job.totals.shared_email) })}
          </Badge>
        ) : null}
        {job.totals.unknown_year ? (
          <Badge variant="outline">
            {t('dataImport.dryRun.totals.unknownYear', { value: formatNumber(job.totals.unknown_year) })}
          </Badge>
        ) : null}
        <Badge variant={job.totals.error > 0 ? 'destructive' : 'outline'}>
          {t('dataImport.dryRun.totals.error', { value: formatNumber(job.totals.error) })}
        </Badge>
      </div>
      <OpeningStockValue job={job} />
      <OpeningOtherDateNotice job={job} />
      <DataImportCustomFieldCounts job={job} />
    </div>
  )
}

/** How many part prices the list changes, and how many rows change only the supplier's offer. */
function SupplierPriceScopeCounts({ job }: { job: ImportJob }) {
  const { t } = useTranslation('settings')
  if (job.status !== 'DRY_RUN_DONE') {
    return null
  }
  const offerOnly = job.totals.supplier_offer_only ?? 0
  return (
    <div className="flex flex-wrap gap-2" data-testid="supplier-price-scope">
      <Badge variant="outline">
        {t('dataImport.dryRun.totals.partPrices', {
          value: formatNumber(job.totals.update - offerOnly),
        })}
      </Badge>
      <Badge variant="outline">
        {t('dataImport.dryRun.totals.offerOnly', { value: formatNumber(offerOnly) })}
      </Badge>
    </div>
  )
}

/** Parts without a brand: one confirmation for all of them, then the preview is run again. */
function ConfirmUnbrandedBrand({ job, options, onOptionsChange }: SupplierPanelsProps) {
  const { t } = useTranslation('settings')
  const waiting = job.totals.brand_unconfirmed ?? 0
  if (waiting === 0 && !options.confirm_unbranded_brand) return null
  return (
    <Label className="flex max-sm:min-h-11 cursor-pointer items-center gap-2 font-normal">
      <Checkbox
        id="step4-opt-confirm-brand"
        checked={Boolean(options.confirm_unbranded_brand)}
        onCheckedChange={(checked) =>
          onOptionsChange({ confirm_unbranded_brand: checked === true })
        }
      />
      {waiting > 0
        ? t('dataImport.dryRun.confirmBrandCount', { value: formatNumber(waiting) })
        : t('dataImport.dryRun.confirmBrand')}
    </Label>
  )
}

export function DataImportDryRunSupplierPanels(props: SupplierPanelsProps) {
  const { t } = useTranslation(['settings', 'common'])
  if (props.entityType !== 'SUPPLIER_PRICE_LIST') {
    return null
  }

  return (
    <>
      <SupplierPriceScopeCounts job={props.job} />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3 bg-muted/50 border rounded-md text-sm">
        <Label className="flex max-sm:min-h-11 cursor-pointer items-center gap-2 font-normal">
          <Checkbox
            id="step4-opt-create-catalog"
            checked={props.options.create_new_catalog_items}
            onCheckedChange={(checked) =>
              props.onOptionsChange({ create_new_catalog_items: checked === true })
            }
          />
          {t('dataImport.mapping.options.createCatalogItems')}
        </Label>
        <Label className="flex max-sm:min-h-11 cursor-pointer items-center gap-2 font-normal">
          <Checkbox
            id="step4-opt-use-as-part-price"
            checked={props.options.use_as_part_price}
            onCheckedChange={(checked) =>
              props.onOptionsChange({ use_as_part_price: checked === true })
            }
          />
          {t('dataImport.mapping.options.useAsPartPrice')}
        </Label>
        <InfoHint label={t('dataImport.mapping.options.useAsPartPriceHintLabel')}>
          {t('dataImport.mapping.options.useAsPartPriceHint')}
        </InfoHint>
        <ConfirmUnbrandedBrand {...props} />
        <RrpBasisSelect
          id="step4-opt-rrp-basis"
          isNet={Boolean(props.options.rrp_is_net)}
          onChange={(rrp_is_net) => props.onOptionsChange({ rrp_is_net })}
        />
        {props.supplierOptionChanged ? (
          <span className="text-xs text-warning ml-auto">
            {t('dataImport.dryRun.rerunRequired')}
          </span>
        ) : null}
      </div>

      {props.priceJumps.flaggedCount > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-4 p-3 bg-warning/10 border border-warning/30 rounded-md text-sm">
          <div className="flex items-center gap-2">
            <Label className="flex max-sm:min-h-11 cursor-pointer items-center gap-2">
              <Checkbox
                id="step4-accept-price-jumps"
                checked={props.priceJumps.acceptAll}
                onCheckedChange={(checked) =>
                  props.priceJumps.onAcceptAllChange(checked === true)
                }
              />
              {t('dataImport.dryRun.priceJumps.accept')}
            </Label>
            <span className="text-xs text-muted-foreground">
              {props.priceJumps.acceptAll
                ? t('dataImport.dryRun.priceJumps.acceptedAll')
                : props.priceJumps.acceptedRowNumbers.length > 0
                  ? t('dataImport.dryRun.priceJumps.acceptedRows', {
                      rows: formatNumber(props.priceJumps.acceptedRowNumbers.length),
                    })
                  : ''}
            </span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={props.priceJumps.onToggleAcceptAll}
          >
            {props.priceJumps.acceptAll
              ? t('dataImport.dryRun.priceJumps.clearSelection')
              : t('dataImport.dryRun.priceJumps.accept')}
          </Button>
        </div>
      ) : null}
    </>
  )
}

type DryRunToolbarProps = {
  rowFilter: ImportRowFilter
  onRowFilterChange: (filter: ImportRowFilter) => void
  onDownloadErrorRows: () => void
  priceFilters?: boolean
}

export function DataImportDryRunToolbar(props: DryRunToolbarProps) {
  const { t } = useTranslation(['settings', 'common'])
  return (
    <div className="flex flex-wrap items-end gap-4">
      <div className="space-y-2">
        <Label htmlFor="import-row-filter">{t('dataImport.dryRun.rowFilter')}</Label>
        <Select
          value={props.rowFilter}
          onValueChange={(value) => props.onRowFilterChange(value as ImportRowFilter)}
        >
          <SelectTrigger id="import-row-filter" className="w-[180px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">{t('dataImport.dryRun.filter.all')}</SelectItem>
            <SelectItem value="ERROR">{t('dataImport.dryRun.filter.error')}</SelectItem>
            <SelectItem value="CREATE">{t('dataImport.dryRun.filter.create')}</SelectItem>
            <SelectItem value="UPDATE">{t('dataImport.dryRun.filter.update')}</SelectItem>
            <SelectItem value="SKIP">{t('dataImport.dryRun.filter.skip')}</SelectItem>
            {props.priceFilters ? (
              <>
                <SelectItem value="BELOW_COST">
                  {t('dataImport.dryRun.filter.belowCost')}
                </SelectItem>
                <SelectItem value="NO_MARKUP">{t('dataImport.dryRun.filter.noMarkup')}</SelectItem>
              </>
            ) : null}
          </SelectContent>
        </Select>
      </div>
      <Button type="button" variant="outline" onClick={props.onDownloadErrorRows}>
        <Download className="mr-2 h-4 w-4" />
        {t('dataImport.dryRun.errorRowsCsv')}
      </Button>
    </div>
  )
}
