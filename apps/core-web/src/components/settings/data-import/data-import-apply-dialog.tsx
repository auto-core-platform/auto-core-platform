import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'

import type { ImportJob } from '@/api/imports'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Checkbox } from '@/components/ui/checkbox'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { formatNumber } from '@/lib/format'

import type { ImportEntityTypeUi } from './import-field-labels'
import { totalsWithChoices } from './import-apply-button'
import { priceLossCount } from './import-price-loss'

export type DataImportApplyDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  job: ImportJob | null
  entityType: ImportEntityTypeUi
  acceptAllPriceJumps: boolean
  acceptedRowNumbers: number[]
  priceLosses?: { acceptAll: boolean; acceptedRowNumbers: number[] }
  /** Rows the Inhaber merges into an existing customer instead of creating one. */
  sameCustomerCount?: number
  isApplying: boolean
  onConfirm: () => void
  olderSnapshotRequired?: boolean
  olderSnapshotAccepted?: boolean
  onOlderSnapshotAcceptedChange?: (accepted: boolean) => void
  snapshotReplacementRequired?: boolean
  snapshotReplacementAccepted?: boolean
  onSnapshotReplacementAcceptedChange?: (accepted: boolean) => void
}

function ApplyDialogConfirmation(props: {
  hint: string
  label: string
  checked: boolean
  onCheckedChange?: (accepted: boolean) => void
}) {
  return (
    <div className="space-y-2 rounded-md border bg-muted/50 p-3">
      <p>{props.hint}</p>
      <Label className="flex min-h-11 cursor-pointer items-center gap-2 font-normal">
        <Checkbox
          checked={props.checked}
          aria-required
          onCheckedChange={(checked) => props.onCheckedChange?.(checked === true)}
        />
        {props.label} *
      </Label>
    </div>
  )
}

/** Mirrors the data types the server can undo (import-undo.guard.ts). */
const UNDO_SUPPORTED: Record<ImportEntityTypeUi, boolean> = {
  CUSTOMER: true,
  VEHICLE: true,
  SUPPLIER_PRICE_LIST: true,
  LABOR_OPERATION: true,
  VENDOR: false,
  PART: false,
  PART_SITE_SETTING: false,
  PART_SITE_HISTORY: false,
  PART_SITE_MONTHLY_QUANTITY: false,
  TYRE_SET: false,
  STOCK_OPENING_BALANCE: false,
  LEGACY_OPEN_ITEM: false,
  VEHICLE_STOCK_OPENING: false,
  VEHICLE_STOCK_OPENING_COST: false,
}

/** The one reason shown under the disabled confirm button. */
function useConfirmReason(props: DataImportApplyDialogProps): string | null {
  const { t } = useTranslation(['settings', 'common'])
  if (props.olderSnapshotRequired === true && props.olderSnapshotAccepted !== true) {
    return t('dataImport.confirm.olderSnapshotReason')
  }
  if (props.snapshotReplacementRequired === true && props.snapshotReplacementAccepted !== true) {
    return t('dataImport.confirm.snapshotReplacementReason')
  }
  return null
}

function ApplyDialogLosses(props: {
  job: ImportJob | null
  priceLosses: DataImportApplyDialogProps['priceLosses']
}) {
  const { t } = useTranslation(['settings', 'common'])
  const total = priceLossCount(props.job)
  if (total === 0) return null
  const confirmed = props.priceLosses?.acceptAll
    ? total
    : (props.priceLosses?.acceptedRowNumbers.length ?? 0)
  return (
    <li>
      {t('dataImport.confirm.priceLosses', {
        confirmed: formatNumber(confirmed),
        total: formatNumber(total),
      })}
    </li>
  )
}

function ApplyDialogSkippedErrors({ job }: { job: ImportJob | null }) {
  const { t } = useTranslation('settings')
  const errors = job?.totals.error ?? 0
  if (errors === 0) return null
  return (
    <p className="font-medium">
      {t('dataImport.confirm.skippedErrors', { count: errors, value: formatNumber(errors) })}
    </p>
  )
}

/** Confirmation dialog that applies the dry-run job to the tenant. */
export function DataImportApplyDialog(props: DataImportApplyDialogProps) {
  const { t } = useTranslation(['settings', 'common'])
  const job = props.job
  const confirmReason = useConfirmReason(props)
  const totals = totalsWithChoices(job, props.sameCustomerCount ?? 0)

  return (
    <AlertDialog open={props.open} onOpenChange={props.onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('dataImport.confirm.title')}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2 text-sm">
              <p>{t('dataImport.confirm.description')}</p>
              <ul className="list-disc pl-5">
                <li>{t('dataImport.confirm.create', { value: formatNumber(totals.create) })}</li>
                <li>{t('dataImport.confirm.update', { value: formatNumber(totals.update) })}</li>
                <li>{t('dataImport.confirm.skip', { value: formatNumber(totals.skip) })}</li>
                {props.entityType === 'SUPPLIER_PRICE_LIST' ? (
                  <li>
                    {t('dataImport.confirm.priceJumps', {
                      value: props.acceptAllPriceJumps
                        ? t('dataImport.confirm.priceJumpsAll')
                        : t('dataImport.confirm.priceJumpsRows', {
                            rows: formatNumber(props.acceptedRowNumbers.length),
                          }),
                    })}
                  </li>
                ) : null}
                <ApplyDialogLosses job={job} priceLosses={props.priceLosses} />
              </ul>
              <ApplyDialogSkippedErrors job={job} />
              {UNDO_SUPPORTED[props.entityType] ? null : (
                <p className="font-medium text-destructive">{t('dataImport.confirm.notUndoable')}</p>
              )}
              {props.olderSnapshotRequired ? (
                <ApplyDialogConfirmation
                  hint={t('dataImport.confirm.olderSnapshotHint')}
                  label={t('dataImport.confirm.olderSnapshotAccept')}
                  checked={props.olderSnapshotAccepted === true}
                  onCheckedChange={props.onOlderSnapshotAcceptedChange}
                />
              ) : null}
              {props.snapshotReplacementRequired ? (
                <ApplyDialogConfirmation
                  hint={t('dataImport.confirm.snapshotReplacementHint')}
                  label={t('dataImport.confirm.snapshotReplacementAccept')}
                  checked={props.snapshotReplacementAccepted === true}
                  onCheckedChange={props.onSnapshotReplacementAcceptedChange}
                />
              ) : null}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            disabled={props.isApplying || confirmReason !== null}
            aria-describedby={disabledReasonDescribedBy('import-apply-disabled-reason', confirmReason)}
            onClick={(event) => {
              event.preventDefault()
              props.onConfirm()
            }}
          >
            {props.isApplying ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {t('dataImport.confirm.confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
        <DisabledReason id="import-apply-disabled-reason" reason={confirmReason} className="text-right" />
      </AlertDialogContent>
    </AlertDialog>
  )
}
