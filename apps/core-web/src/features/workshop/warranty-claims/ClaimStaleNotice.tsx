import { useTranslation } from 'react-i18next'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button, buttonVariants } from '@/components/ui/button'
import type { WarrantyFieldKey } from '@/api/warranty-brands'
import { useWarrantyFieldName } from '@/components/warranty/use-field-name'
import { formatDate } from '@/lib/format'
import { canStillEdit, type DraftField } from './claim-save-base'
import type { ClaimReview } from './claim-stale-store'
import { warrantyClaimTypeLabel, type ClaimLineRow, type WarrantyClaimDraft } from './warranty-claim-form'

const FIELD_LABELS = {
  type: 'warranty.editor.claimType',
  complaint: 'warranty.editor.complaint',
  causeCorrection: 'warranty.editor.cause',
  claimedAmount: 'warranty.editor.amountLabel',
  lineItemIds: 'warranty.editor.affectedLines',
  externalReference: 'warranty.editor.oemReference',
  decisionDate: 'warranty.editor.decisionDate',
  decisionNote: 'warranty.editor.decisionNote',
  data: 'warranty.stale.brandData',
  causingPartLineItemId: 'warranty.stale.causingPart',
  mainLabourLineItemId: 'warranty.stale.mainLabour',
  approvedAmount: 'warranty.difference.promisedLabel',
  differenceBearer: 'warranty.difference.bearerLabel',
  submitByDate: 'warrantyOverview.columns.submitBy',
  followUpDate: 'warrantyOverview.columns.followUp',
} as const

/** One field of a draft as the advisor reads it. */
function useFieldText(rows: readonly ClaimLineRow[]) {
  const { t } = useTranslation('workshop')
  const fieldName = useWarrantyFieldName()
  const line = (id: string) => {
    const row = rows.find((entry) => entry.id === id)
    return row ? `${row.itemNo} · ${row.description}` : id
  }
  return (draft: WarrantyClaimDraft, field: DraftField): string => {
    const text = (): string => {
      switch (field) {
        case 'type':
          return warrantyClaimTypeLabel(draft.type)
        case 'lineItemIds':
          return draft.lineItemIds.map(line).join('\n')
        case 'data':
          return Object.entries(draft.data).map(([key, value]) => `${fieldName(key as WarrantyFieldKey)}: ${value}`).join('\n')
        case 'causingPartLineItemId':
        case 'mainLabourLineItemId':
          return draft[field] ? line(draft[field]) : ''
        case 'decisionDate':
        case 'submitByDate':
        case 'followUpDate':
          return draft[field] ? formatDate(draft[field]) : ''
        case 'differenceBearer':
          return draft.differenceBearer ? t(`warranty.difference.bearer.${draft.differenceBearer}`) : ''
        default:
          return draft[field]
      }
    }
    return text() || t('orderDetail.conflict.empty')
  }
}

type ClaimStaleNoticeProps = {
  stale: {
    held: boolean
    review: ClaimReview | null
    reloading: boolean
    reload: () => Promise<boolean>
    setOpen: (open: boolean) => void
    resolve: (keepMine: boolean) => void
  }
  mine: WarrantyClaimDraft
  rows: readonly ClaimLineRow[]
  /** Saves what is left of the own entries. */
  onSave: () => void
}

/** AUT-4236: tells that somebody else saved the claim first, and lets the advisor choose per reload. */
export function ClaimStaleNotice({ stale, mine, rows, onSave }: ClaimStaleNoticeProps) {
  const { t } = useTranslation('workshop')
  const fieldText = useFieldText(rows)
  if (!stale.held) return null
  const { review } = stale
  const canKeepMine = review?.conflicts.some((field) => canStillEdit(field, review.status)) ?? false

  const reload = async () => {
    if (stale.reloading) return
    if (review) stale.setOpen(true)
    else if (await stale.reload()) onSave()
  }
  const choose = (keepMine: boolean) => {
    stale.resolve(keepMine)
    onSave()
  }

  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-warning px-4 py-3">
      <div className="text-sm">
        <p className="font-medium">{t('warranty.stale.title')}</p>
        <p className="text-muted-foreground">{t('warranty.stale.kept')}</p>
      </div>
      <Button
        variant="outline"
        className="min-h-11"
        // Not `disabled`: the focus must stay here, so the dialog can give it back.
        aria-busy={stale.reloading}
        data-action-exempt="ui-state"
        onClick={() => void reload()}
      >
        {t('warranty.stale.reload')}
      </Button>
      <AlertDialog open={review?.open === true} onOpenChange={stale.setOpen}>
        <AlertDialogContent aria-describedby={undefined} className="max-h-[90dvh] overflow-y-auto">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('warranty.stale.title')}</AlertDialogTitle>
          </AlertDialogHeader>
          {review?.movedTo && (
            <p className="flex flex-wrap items-center gap-2 text-sm" data-testid="claim-conflict-status">
              {t('warranty.stale.newStatus')} <StatusBadge status={review.movedTo} />
            </p>
          )}
          {review?.conflicts.map((field) => (
            <section key={field} className="space-y-1 text-sm" data-testid={`claim-conflict-${field}`}>
              <h3 className="font-medium">{t(FIELD_LABELS[field])}</h3>
              {!canStillEdit(field, review.status) && <p className="text-destructive">{t('warranty.stale.locked')}</p>}
              {[
                { key: 'theirs', label: t('orderDetail.conflict.theirs'), draft: review.theirs },
                { key: 'mine', label: t('orderDetail.conflict.mine'), draft: mine },
              ].map((version) => (
                <div key={version.key} data-testid={`claim-conflict-${field}-${version.key}`}>
                  <p className="text-muted-foreground">{version.label}</p>
                  <p className="max-h-32 select-text overflow-y-auto whitespace-pre-wrap break-words rounded-md border p-2">
                    {fieldText(version.draft, field)}
                  </p>
                </div>
              ))}
            </section>
          ))}
          <AlertDialogFooter className="gap-2 sm:flex-wrap sm:space-x-0">
            <AlertDialogCancel className="mt-0 min-h-11">{t('warranty.stale.back')}</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: 'outline', className: 'min-h-11 text-foreground' })}
              onClick={() => choose(false)}
            >
              {t('orderDetail.conflict.keepTheirs')}
            </AlertDialogAction>
            {canKeepMine && (
              <AlertDialogAction className="min-h-11" onClick={() => choose(true)}>
                {t('orderDetail.conflict.saveMine')}
              </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
